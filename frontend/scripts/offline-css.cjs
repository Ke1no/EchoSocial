// The preview bundle uses the handwritten component styles without Tailwind.
module.exports = () => ({
  postcssPlugin: 'echo-preview',
  AtRule: { tailwind(rule) { rule.remove() } },
})
module.exports.postcss = true
