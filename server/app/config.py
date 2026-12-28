from __future__ import annotations

from typing import Optional

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", case_sensitive=True, extra="ignore"
    )

    DATABASE_URL: str = "sqlite:///./dev.db"
    APP_SECRET_KEY: str = "development-only-change-me"
    APP_ENV: str = "development"
    APP_NAME: str = "networkfamily"
    APP_VERSION: str = "0.1.0"
    APP_COMMIT: str = ""
    APP_BUILD_TIME: str = ""
    UPLOAD_DIR: str = "./uploads"
    BOOTSTRAP_ADMIN_USERNAME: Optional[str] = None
    BOOTSTRAP_ADMIN_PASSWORD: Optional[str] = None
    SESSION_COOKIE_SECURE: bool = False
    SESSION_MAX_AGE: int = 43200
    TRUSTED_PROXIES: str = "127.0.0.1,::1"
    LLM_BASE_URL: Optional[str] = None
    LLM_API_KEY: Optional[str] = None
    LLM_MODEL: Optional[str] = None
    MAX_UPLOAD_MB: int = 50
    NIGHTINGALE_BASE_URL: Optional[str] = None
    NIGHTINGALE_API_TOKEN: Optional[str] = None
    NIGHTINGALE_ALERT_PATH: str = "/api/n9e/alert-cur-events"
    NIGHTINGALE_TIMEOUT_SECONDS: float = 10.0
    TACACS_LOG_DIR: str = "/var/log/tac_plus-ng"
    TACACS_CONFIG_PATH: str = "/usr/local/etc/tac_plus-ng.cfg"
    TACACS_INGEST_TOKEN: Optional[str] = None

    @model_validator(mode="after")
    def validate_production_secret(self):
        if self.APP_ENV.lower() in {"production", "prod"}:
            if not self.APP_SECRET_KEY or self.APP_SECRET_KEY == "development-only-change-me" or len(self.APP_SECRET_KEY) < 32:
                raise ValueError("APP_SECRET_KEY must be a unique secret of at least 32 characters in production")
        return self


settings = Settings()
