from fastapi import APIRouter, FastAPI

from app import get_user

router = APIRouter(prefix="/users")


@router.get("/{user_id}")
def read_user(user_id: int):
    return get_user(user_id)


app = FastAPI()
app.include_router(router, prefix="/api")
