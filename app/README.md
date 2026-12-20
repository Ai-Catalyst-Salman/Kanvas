# Easel: Milestone 1 editor

A clean-room presentation and poster editor built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zustand + zundo and zod.

```bash
npm install
npm run dev            # http://localhost:3000
npm run typecheck && npm run lint && npm test
npm run schema         # regenerate ../specs/document.schema.json
npm run build && npx next start -p 3100 &   # then:
node scripts/smoke.mjs http://localhost:3100   # browser smoke test (uses installed Chrome)
```

## Architecture

| Path | Role |
|---|---|
| `lib/schema.ts` | Document → Pages[] → Elements[] (zod). The single source of truth for types and JSON Schema. |
| `lib/geometry.ts` | Rotation-aware bounds, anchored resize, angle snapping, move snapping. |
| `store/editor.ts` | Zustand store. zundo tracks only `doc` (50 steps). `beginGesture`/`endGesture` turn a drag into one step, and `coalesce` merges slider and colour edits. |
| `components/editor/Stage.tsx` | Viewport: page at logical size under `scale(zoom)`, pointer gestures, drop target, wheel zoom. |
| `components/editor/PageView.tsx` | Pure renderer of one page. It is reused by thumbnails and present mode, and is the render target for M3 exports. |
| `components/editor/SelectionOverlay.tsx` | Screen-space handles, rotation, guides. |
| `hooks/useShortcuts.ts` | Keyboard and clipboard contracts. |

## Storage: Google Drive (Batch 5)
- Sign in with Google (Google Identity Services, `drive.file` scope only). Designs, folders, uploads, brand kits and recents are stored in the user's Drive under `Easel Designs/`. There is no backend database. See `../specs/parity/batch5-google-drive.md`.
- Configure in `.env.local` (git-ignored; copy `.env.example`): `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (OAuth Web client; add every origin you run on, such as `http://localhost:3000`, to its authorized JavaScript origins; never add the client secret). `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN` optionally limits the account chooser to one Workspace domain and explains the mismatch; real enforcement is the consent screen's "Internal" audience. `NEXT_PUBLIC_GOOGLE_API_KEY` is optional: it lets signed-out visitors open designs shared as "Anyone with the link" on `/view/<fileId>`. Without a client id, the editor keeps working with browser storage only.
- Signed out, offline or with an expired session, `useLocalAutosave` keeps the open design in this browser.

## Integration points for later milestones
- **M3 (Playwright / PptxGenJS):** render `PageView` from exported JSON in a headless route for PNG/PDF. Map elements 1:1 to PptxGenJS shapes, text and images; geometry is already in logical units with centre-based rotation.

## Known limits (tracked in `../specs/ledger.json`)
- Resize and rotate apply to single selections only. There is no grouping or align/distribute yet.
- Fonts are the browser's system fonts until the M2 font catalogue.
- Uploaded images are stored inline as data URLs, which can make large designs too big for localStorage (the save indicator shows this). Signed in, the Drive copy has no such limit.
