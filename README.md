# renv.lock Visualizer

Short description: a lightweight Docker app that lets you upload an `renv.lock` file and explore package dependency graphs in the browser.

Two-container Docker app:
- **backend**: FastAPI service that parses uploaded `renv.lock`
- **ui**: static web UI served by Nginx

## What it does

Upload an `renv.lock` file and view tabs for:
- `Dependencies` (from `Depends`)
- `Imports` (from `Imports`)
- `Suggested` (from `Suggests`)
- `LinkingTo` (from `LinkingTo`)
- `Main Packages` (graph with only lockfile packages, versioned node labels, and edges only between those lockfile packages)

Use the `Find` input to locate package names:
- In every tab, matching nodes are selected and focused.

Main nodes (packages present in the lockfile) show version in the node label.

Large lockfiles are supported by setting Nginx `client_max_body_size` to unlimited.

## Issues already met

- [x] Very large lockfiles can still be slow to render in the browser because graph layout runs client-side.
- [x] Backend validation is strict: only UTF-8 files with `.lock` extension are accepted.
- [x] Parser requires a valid JSON root object with a `Packages` object; non-standard lockfile structures are rejected.
- [x] Uploaded files are read fully in memory on the backend, which can increase RAM usage for huge files.

## Next steps

- Add a large-graph mode (reduced physics + progressive filtering) to keep UI responsive on huge lockfiles.
- Relax upload checks by validating JSON structure first, then warn instead of hard-failing on filename extension.
- Add parser fallbacks for common `renv.lock` variants and return field-level warnings when data is missing.
- Move to streamed upload/parse flow (or enforce max file size) to reduce peak backend memory usage.

## Run

From project root:

```bash
docker compose up --build
```

Open:
- UI: http://localhost:8080
- Backend health: http://localhost:8000/api/health

## Example file

A sample lockfile is provided at:

- `data/renv.lock`
