// Minimal ESLint config: one guardrail rule, no style linting.
// `toISOString()` is always UTC; deriving a local date/month from it is a bug.
// A name nobody declared only fails when that line runs: it broke the POS charge keypad and three other screens unnoticed.
// Node's own globals plus the browser ones the code uses; a new browser API is added here the first time it appears.
const KNOWN_GLOBALS = Object.fromEntries([
  ...Object.getOwnPropertyNames(globalThis),
  ..."window document localStorage sessionStorage indexedDB caches location history navigation screen self clients visualViewport innerWidth innerHeight devicePixelRatio require".split(" "),
  ..."requestAnimationFrame cancelAnimationFrame getComputedStyle matchMedia scrollTo addEventListener removeEventListener dispatchEvent createImageBitmap reportError CSS".split(" "),
  ..."Node Element HTMLElement HTMLInputElement HTMLCanvasElement HTMLImageElement HTMLMediaElement HTMLVideoElement NodeFilter Storage DOMParser XMLSerializer XMLHttpRequest FileReader DataTransfer".split(" "),
  ..."KeyboardEvent MouseEvent PointerEvent TouchEvent WheelEvent ClipboardEvent ClipboardItem ResizeObserver MutationObserver IntersectionObserver Notification IDBRequest".split(" "),
  ..."Image ImageData ImageDecoder OffscreenCanvas Path2D DOMMatrix DOMPoint DOMRect FontFace BarcodeDetector Audio AudioContext MediaRecorder MediaStream VideoEncoder VideoFrame DOMPurify".split(" "),
].map((name) => [name, "readonly"]));

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-*/**",
      "**/src-tauri/target/**",
      "**/src-tauri/target-*/**",
      "prisma/migrations/**",
      "docs/**",
      "**/*.min.js",
      "**/.vite/**",
      "apps/api/bundles/**",
      "modules/custom/.previews/**",
      ".artifacts/**",
      // .e2e/ is git-ignored local scratch (baseline source copies, fixtures, screenshots). The one file
      // force-added to Git there stays linted: keep this list in sync with `git ls-files .e2e`.
      ".e2e/*",
      "!.e2e/purchases-unlink-ui.mjs",
    ],
  },
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    linterOptions: { reportUnusedDisableDirectives: false },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    // The codebase has many `// eslint-disable-next-line react-hooks/*` comments.
    // We don't lint hooks here, but ESLint 9 errors on disable-comments that
    // name an unknown rule, so register them as no-ops.
    plugins: {
      "react-hooks": {
        rules: {
          "exhaustive-deps": { create: () => ({}) },
          "rules-of-hooks": { create: () => ({}) },
        },
      },
    },
    rules: {
      // Every deliberate-UTC site carries an inline `eslint-disable ... -- <reason>`.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='slice'][callee.object.callee.property.name='toISOString']",
          message:
            "toISOString() is UTC. Use toLocalIso()/toLocalMonth() from @runly/core to derive a local date/month.",
        },
        {
          selector:
            "CallExpression[callee.property.name='split'][callee.object.callee.property.name='toISOString']",
          message:
            "toISOString() is UTC. Use toLocalIso() from @runly/core to derive a local date.",
        },
        {
          // A <button> without type is a submit inside a form: action buttons would save it.
          selector:
            "JSXOpeningElement[name.name='button']:not(:has(JSXAttribute[name.name='type'])):not(:has(JSXSpreadAttribute))",
          message:
            'Give every <button> a type: type="button" for actions, type="submit" only for the form\'s save button.',
        },
      ],
    },
  },
  {
    files: ["apps/*/src/**/*.{js,jsx,mjs}", "apps/local-runtime/ui/*.js", "packages/*/src/**/*.{js,jsx,mjs}"],
    ignores: ["packages/pos-ui/src/kit.js"], // template: its build fills __ICONS__
    languageOptions: { globals: KNOWN_GLOBALS },
    rules: { "no-undef": "error" },
  },
];
