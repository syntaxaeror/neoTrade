from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    KOTAK_CONSUMER_KEY: str
    KOTAK_ENVIRONMENT: str = "prod"        # "prod" or "uat"
    KOTAK_MOBILE_NUMBER: str
    KOTAK_UCC: str
    KOTAK_MPIN: str
    KOTAK_NEO_FIN_KEY: str | None = None

    SESSION_COOKIE_SECURE: bool = False

    CORS_ORIGINS: list[str] = ["http://localhost:5173"]

    class Config:
        env_file = ".env"

settings = Settings()