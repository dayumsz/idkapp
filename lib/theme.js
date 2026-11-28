export const themes = [
  { id: 'dark', name: 'Dark', c: ['#313338', '#dbdee1', '#5865f2'] },
  { id: 'darker', name: 'Darker (AMOLED)', c: ['#000000', '#e3e5e8', '#5865f2'] },
  { id: 'light', name: 'Light', c: ['#ffffff', '#060607', '#5865f2'] }
]

export const getTheme = () => {
  try {
    const t = localStorage.getItem('theme')
    return themes.some(x => x.id === t) ? t : 'dark'
  } catch { return 'dark' }
}

export const setTheme = id => {
  document.documentElement.dataset.theme = id
  try { localStorage.setItem('theme', id) } catch {}
}
