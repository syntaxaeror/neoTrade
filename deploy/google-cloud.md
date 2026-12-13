# Deploy Neo Terminal to Google Cloud

Use one Compute Engine VM in Mumbai (`asia-south1`). The VM's reserved IPv4 is both the website address and the source IPv4 to register with Kotak Neo. Caddy provides HTTPS and a separate website password. The FastAPI process manages the single Kotak session and authorizes the market-data WebSocket.

## 1. Create the cloud resources

Select a [Google Cloud project](https://console.cloud.google.com/projectselector2/home/dashboard) with [billing enabled](https://console.cloud.google.com/billing), then open [Cloud Shell](https://shell.cloud.google.com/). These commands create a VM, disk and reserved address that can incur charges. Use the [Google Cloud Pricing Calculator](https://cloud.google.com/products/calculator) for the Mumbai estimate. The disk and reserved IP can still incur charges when the VM is stopped.

In Cloud Shell, replace `YOUR_PROJECT_ID` with your project ID and run each group in order. Use the dedicated network below so its firewall can be managed independently.

```bash
PROJECT_ID=YOUR_PROJECT_ID
gcloud config set project "$PROJECT_ID"
gcloud services enable compute.googleapis.com iap.googleapis.com

gcloud compute networks create neo-terminal-net --subnet-mode=custom
gcloud compute networks subnets create neo-terminal-subnet \
  --network=neo-terminal-net --region=asia-south1 --range=10.30.0.0/24

gcloud compute firewall-rules create neo-terminal-iap-ssh \
  --network=neo-terminal-net --allow=tcp:22 \
  --source-ranges=35.235.240.0/20 --target-tags=neo-terminal
gcloud compute firewall-rules create neo-terminal-web \
  --network=neo-terminal-net --allow=tcp:80,tcp:443 \
  --source-ranges=0.0.0.0/0 --target-tags=neo-terminal

gcloud compute addresses create neo-terminal-ip --region=asia-south1
STATIC_IP=$(gcloud compute addresses describe neo-terminal-ip \
  --region=asia-south1 --format='value(address)')
echo "$STATIC_IP"

gcloud compute instances create neo-terminal \
  --zone=asia-south1-a --machine-type=e2-medium \
  --subnet=neo-terminal-subnet --address="$STATIC_IP" --tags=neo-terminal \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB --boot-disk-type=pd-balanced \
  --no-service-account --no-scopes
```

The VM needs no Google Cloud service account. Your Google identity needs [IAP and SSH access](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap). The [VPC rules](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding) allow SSH through IAP and public certificate validation on ports 80 and 443. FastAPI remains on the private Docker network.

## 2. Upload the application

Run this in **local PowerShell from the repository root**. It packages the current application source, including working-tree edits, using an explicit file list that excludes local environment files, Git history and broker logs.

```powershell
$bundle = Join-Path ([System.IO.Path]::GetTempPath()) 'neo-terminal-source.tar.gz'
tar.exe -czf $bundle --exclude=__pycache__ .dockerignore compose.yaml deploy/Dockerfile deploy/Caddyfile backend/app backend/requirements.txt backend/.env.example frontend/src frontend/package.json frontend/package-lock.json frontend/index.html frontend/postcss.config.js frontend/tailwind.config.js frontend/tsconfig.json frontend/vite.config.ts
if ($LASTEXITCODE -ne 0) { throw 'Could not create deployment archive' }
Write-Output $bundle
```

In the Cloud Shell menu, use **Upload** to upload the archive to your Cloud Shell home directory. In **Cloud Shell** run:

```bash
gcloud compute scp ~/neo-terminal-source.tar.gz neo-terminal:~/neo-terminal-source.tar.gz \
  --zone=asia-south1-a --tunnel-through-iap
gcloud compute ssh neo-terminal --zone=asia-south1-a --tunnel-through-iap
```

## 3. Configure and start the website

On the **Ubuntu VM**, follow Docker's [install using the apt repository](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository) steps, including `docker-buildx-plugin` and `docker-compose-plugin`. Confirm with `sudo docker compose version`.

```bash
mkdir -p ~/neo-terminal
tar -xzf ~/neo-terminal-source.tar.gz -C ~/neo-terminal
cd ~/neo-terminal
umask 077
cp -n backend/.env.example backend/.env
nano backend/.env
```

Fill in your current Kotak settings directly on the VM. Enter values after `=` without surrounding quotes because Compose passes that file literally. The production configuration supplies the secure-cookie flag and HTTPS origin. Rotate any Kotak credentials previously embedded in source before using the site.

For the initial website address, use the reserved IPv4. For a domain or subdomain you own, point a DNS `A` record to that IPv4, confirm DNS resolves to the VM, and use the name as `TERMINAL_HOST`. The value is a hostname or IPv4 without `https://`, a port or a trailing slash. Caddy requests and renews a [Let's Encrypt short-lived certificate](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability) for the selected address.

On the VM, generate a hash for a strong website password distinct from your Kotak credentials. The command prompts for the cleartext password and prints the hash.

```bash
sudo docker run --rm -it caddy:2.11-alpine caddy hash-password
nano .env
```

In the root `.env`, use this format. Keep the single quotes around the generated hash so Compose treats `$` characters literally.

```dotenv
TERMINAL_HOST=YOUR_STATIC_IP_OR_HOSTNAME
TERMINAL_PASSWORD_HASH='PASTE_GENERATED_HASH_HERE'
```

```bash
sudo docker compose config --quiet
sudo docker compose up -d --build
sudo docker compose ps
sudo docker compose logs --tail=60 web backend
```

## 4. Verify before using it for trading

1. Open `https://YOUR_STATIC_IP_OR_HOSTNAME`. Confirm the browser trusts the certificate and prompts for website credentials. Sign in as `terminal` with the website password you chose.
2. In [Kotak Neo's Trade API settings](https://www.kotakneo.com/platform/kotak-neo-trade-api/static-ip-details/), register the reserved IPv4 as the primary allowlisted IP for this setup. If you still use an existing primary IP, review Kotak's change limits and secondary IP guidance before replacing it.
3. Sign in to the terminal with your Kotak TOTP. Check that the dashboard loads, quotes stream and positions match the broker's view. In browser developer tools, the `/ws` request should show `101 Switching Protocols` after login.
4. When updating, upload the new source and rerun `sudo docker compose up -d --build`. Recreating the backend clears its in-memory login session. If an order response was uncertain when the process restarted, check the Kotak order book before retrying.
