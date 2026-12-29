// Apply the saved tablet layout before the first paint to avoid a flash.
try {
  if (localStorage.getItem('rookmark.forceTablet') === 'true') {
    document.documentElement.dataset.forceTablet = 'true'
  }
} catch (error) {}
