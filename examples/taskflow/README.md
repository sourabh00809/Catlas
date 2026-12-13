# TaskFlow

TaskFlow is a small but realistic full-stack example used by Code Atlas. It is a
deliberately ordinary project: a FastAPI + SQLAlchemy backend and a React +
TypeScript frontend.

It contains the situations Code Atlas is designed to explain honestly:

- a layered backend (router → service → repository → database)
- duplicate names in different files (`Task` exists on both sides)
- external HTTP calls to a third-party service
- dynamic dispatch through a dictionary of handlers, which must **not** be
  drawn as a verified call edge
- a React component tree with callbacks and optional chaining

## Run the backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

## Run the frontend

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server proxies `/api` to `http://127.0.0.1:8000`.
