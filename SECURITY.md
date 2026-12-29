# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in `tistory-backup-sync-blog`, please do **not** open a public GitHub issue with exploit details.

Instead, report it via GitHub Private Vulnerability Reporting on this repository or email `dev.seungdols@gmail.com`.

## Credential Hygiene

- Never commit `.env.local`, `.env`, or Cloudflare R2 API keys into git.
- Scope your Cloudflare R2 API token strictly to the single target bucket with **Object Read & Write** permissions only.
- In GitHub Actions, store R2 credentials only in **Repository Secrets** (never in `sync.config.json` or workflow YAML).
