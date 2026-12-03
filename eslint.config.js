import antfu from '@antfu/eslint-config'

export default antfu({
  vue: true,
}, {
  // These two are boot inputs (scripts/boot-inputs.mjs hashes them): reformatting
  // them would invalidate public/boot/ and force a `pnpm gen:boot`. Drop this
  // override the next time they are edited and the boot assets regenerated anyway.
  files: ['scripts/gen-boot-assets.mjs', 'scripts/boot-inputs.mjs'],
  rules: {
    'antfu/reasonable-newline': 'off',
  },
})
