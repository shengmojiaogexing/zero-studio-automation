# ZERO STUDIO Agent Rules

This project follows the Agentic Coding Rulebook in `docs/agentic-rulebook/`.
Rules are mandatory unless a direct user instruction overrides them.

## Project map

| Path | Purpose |
|---|---|
| `apps/booking-site/` | 预约站、客户门户、票务页面（Node/Express/SQLite） |
| `apps/control-center/` | 中控台（FastAPI + 静态前端） |
| `widget-app/` | Electron 工作台 |
| `pipelines/` | 后期、修图、导播、PS 桥 |
| `services/im-gateway/` | 微信/QQ 网关 |
| `docs/` | 架构、部署、运维、规则 |
| `infra/napcat/` | 本地 NapCat（不提交） |

## Commands

```powershell
# Workbench
cd widget-app
node --check main.js
node --check preload.js
node --check panel.js
powershell -ExecutionPolicy Bypass -File pack_asar.ps1

# Booking / control
python -m py_compile apps/control-center/main.py
node --check apps/booking-site/server.js

# Tests (if present)
python -m pytest
npm test
```

## Security rules

- Never commit `.env`, `*.db`, uploads, logs, keys, certificates, NapCat data.
- Sensitive values live in `.private/` or `sensitive/`, never in source or docs.
- Do not print full tokens, passwords, or private keys in logs, screenshots, or final answers.
- Server changes: back up config first (`*.bak.<timestamp>`), then `nginx -t` / `systemctl restart`.
- Public repos must use placeholders: `<DOMAIN>`, `<SERVER_IP>`, `<TOKEN>`.

## Browser / desktop safety

- Never kill the user's browser or all browser processes.
- Automated browser tests must use a unique `--user-data-dir`, unique CDP port, and only terminate the exact PID tree started by the task.
- Do not use global `taskkill /IM msedge.exe` / `Stop-Process -Name msedge`.

## Coding rules

- Read the target file before editing; prefer small targeted edits.
- Keep UI text complete and readable; no clipped/overlapping text.
- No hard-coded production domains or credentials in new code.
- Parallelize independent network requests; avoid blocking the main process.
- Every server-side change must be verified with an HTTP check or a headless UI check.

## Review checklist

1. Secrets / PII not introduced.
2. Inputs validated; no SQL string concatenation.
3. Auth checked on every admin endpoint.
4. Error paths return safe messages, not stack traces.
5. UI works at 390px mobile width and desktop.
6. `node --check` / `py_compile` / `nginx -t` pass.
7. Diff contains only intended files.
