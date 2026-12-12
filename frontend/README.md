# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Web release

The **Web release checks** GitHub workflow builds the frontend, checks PHP syntax,
and opens a prepared setlist after stopping the test server. Successful main
builds produce a `worship-web.zip` artifact for the existing admin release upload.
The uploader writes new assets before switching `index.html`.

To restore the files replaced by a ZIP deployment, run
`php frontend/scripts/rollback-web-release.php <backup-id>` from the repository
root on the server. Use the backup ID displayed after applying the package.
Previous content-hashed assets are retained so both releases can finish loading.
