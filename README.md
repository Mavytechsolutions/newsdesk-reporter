# Ziqrax app
Node 22, no dependencies (built-in SQLite). Data in DATA_DIR (database + uploaded files).
Env: PORT, DATA_DIR, COOKIE_SECURE=1 (behind https), OWNER_PHONE/OWNER_PASSWORD/OWNER_NAME/OWNER_ORG/OWNER_PLAN (first start only).
Test: `DATA_DIR=/tmp/zx PORT=8098 OWNER_PHONE=9959959524 OWNER_PASSWORD=ownerpass1 node server.mjs` then `python3 tests/flow.py`.
