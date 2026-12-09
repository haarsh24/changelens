from ..db import session
from ..models import User


def get_user(user_id):
    return session.query(User).get(user_id)


def create_user(email):
    user = User(email=email)
    session.add(user)
    return user


class Mailer:
    def send(self, to):
        return self.render(to)

    def render(self, to):
        return to


def notify(address):
    mailer = Mailer()
    return mailer.send(address)


def shadowed(get_user):
    return get_user(1)
