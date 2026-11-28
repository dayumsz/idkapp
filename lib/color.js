function hexToRgb(hex) {
  const h = hex.replace('#', '')
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const int = parseInt(n, 16)
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255]
}

function relativeLuminance([r, g, b]) {
  const a = [r, g, b].map(v => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]
}

// Given the (up to two) colors used as a card's custom background, return CSS variable
// overrides so text drawn on top of it stays readable: light background -> dark text, and
// vice-versa. Returns null when no custom color is set, so the theme's own colors keep showing.
export function cardTextVars(...colors) {
  const set = colors.filter(Boolean)
  if (!set.length) return null
  const [r, g, b] = set.reduce((acc, c) => {
    const rgb = hexToRgb(c)
    return [acc[0] + rgb[0], acc[1] + rgb[1], acc[2] + rgb[2]]
  }, [0, 0, 0]).map(v => v / set.length)
  const light = relativeLuminance([r, g, b]) > 0.5
  const vars = light
    ? { '--text': '#060607', '--muted': '#5c5e66', '--faint': '#80838b', '--divider': 'rgba(0,0,0,.15)' }
    : { '--text': '#f2f3f5', '--muted': '#949ba4', '--faint': '#6d6f78', '--divider': 'rgba(255,255,255,.15)' }
  return { ...vars, color: vars['--text'] }
}
