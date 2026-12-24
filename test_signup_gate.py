"""Offline checks that public sign-up is closed unless SIGNUP_ENABLED=true."""
from __future__ import annotations

import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent / "aws/lambdas/api"))
sys.path.insert(0, str(Path(__file__).parent / "aws/lambdas/shared"))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from config import get_config  # noqa: E402
from routers import auth  # noqa: E402


class _FakeDb:
    def __init__(self):
        self.created = []

    def get_user_by_email(self, email):
        return None

    def create_user(self, user):
        self.created.append(user)
        return True


def _client(signup_enabled: bool):
    db = _FakeDb()
    cfg = types.SimpleNamespace(signup_enabled=signup_enabled, jwt_secret="test-secret")
    app = FastAPI()
    app.include_router(auth.make_router(db, cfg, lambda: None))
    return TestClient(app), db


class SignupGateTests(unittest.TestCase):
    payload = {"email": "new@example.com", "password": "a-long-enough-password"}

    def test_signup_is_rejected_when_disabled(self):
        client, db = _client(signup_enabled=False)
        response = client.post("/auth/signup", json=self.payload)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(db.created, [])

    def test_signup_works_when_enabled(self):
        client, db = _client(signup_enabled=True)
        response = client.post("/auth/signup", json=self.payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(db.created), 1)

    def test_config_defaults_to_closed(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(get_config().signup_enabled)
        with patch.dict(os.environ, {"SIGNUP_ENABLED": "true"}, clear=True):
            self.assertTrue(get_config().signup_enabled)


if __name__ == "__main__":
    unittest.main()
