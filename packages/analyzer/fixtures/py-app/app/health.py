import os

from flask import Flask

web = Flask(__name__)


@web.route("/health", methods=["GET"])
def health():
    return os.getenv("APP_ENV")
