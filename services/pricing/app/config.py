import os


class Settings:
    database_url = os.getenv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/tripsphere")
    db_schema = os.getenv("DB_SCHEMA", "tripsphere")
    service_key = os.getenv("SERVICE_KEY", "dev-service-key")


settings = Settings()
