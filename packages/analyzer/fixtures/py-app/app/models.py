from sqlalchemy import Column, String

from .db import Base


class User(Base):
    __tablename__ = "users"
    email = Column(String)
