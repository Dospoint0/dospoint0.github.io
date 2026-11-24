# Project instructions

- Read PROJECT_CONTEXT.md before implementation. It defines current goals and approved assets; inspect actual source and GLB metadata rather than guessing.
- Work in the existing Vite/TypeScript/Three.js project. Refactor substantially if justified, but avoid unnecessary dependencies and preserve useful existing behavior.
- Never modify Blender files, original exports, source textures, scene geometry, UVs, camera transforms or approved asset composition. Runtime effects and copied web assets are allowed. If Blender authoring is needed, describe it for the user instead.
- Protect existing work: inspect git status, do not discard user changes, do not run destructive git commands. If no repository/baseline exists, create a non-destructive local backup before edits (exclude dependencies/build output). Do not commit or publish unless requested.
- Implement the requested experience end to end; make reasonable reversible decisions without repeatedly asking for approval. Missing credentials, content or Blender changes should use documented fallbacks rather than block unrelated work.
- Respect browser security policies, never expose secrets, never fabricate email delivery or test results. No deployment or external account changes without approval.
- Run typecheck/build and available runtime tests. Report actual results, limitations, assumptions, and precise user-side setup steps. Keep documentation current.
