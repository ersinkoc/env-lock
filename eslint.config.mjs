import { oxogConfig } from './eslint.base.mjs';

export default [
  ...oxogConfig(),
  {
    // .env content and ANSI escapes are matched on control characters by design.
    rules: { 'no-control-regex': 'off' },
  },
];
