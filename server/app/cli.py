from __future__ import annotations

import argparse

from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal


def main() -> None:
    parser = argparse.ArgumentParser(description="NetworkFamily backend administration")
    subparsers = parser.add_subparsers(dest="command", required=True)
    create_admin = subparsers.add_parser("create-admin", help="Create an administrator")
    create_admin.add_argument("--username", required=True)
    create_admin.add_argument("--password", required=True)
    create_admin.add_argument("--display-name", default="")
    args = parser.parse_args()

    if args.command == "create-admin":
        if len(args.password) < 8:
            parser.error("password must contain at least 8 characters")
        from app.security import hash_password
        from app.models import User

        db = SessionLocal()
        try:
            if db.query(User).filter(User.username == args.username).first() is not None:
                parser.error("username already exists")
            user = User(
                username=args.username,
                password_hash=hash_password(args.password),
                display_name=args.display_name or args.username,
                roles=["admin"],
                status="active",
            )
            db.add(user)
            db.commit()
            print("Created admin user: " + user.username)
        except IntegrityError:
            db.rollback()
            parser.error("username already exists")
        finally:
            db.close()


if __name__ == "__main__":
    main()
