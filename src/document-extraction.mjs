// W3C Understanding pages identify an exact, static document root. Keep the
// editorial examples and references inside that root without admitting sidebars.
export function documentExtractionOptions(doc, url) {
  const { hostname, pathname } = new URL(url);
  if (!['w3.org','www.w3.org'].includes(hostname) || !/^\/WAI\/WCAG(?:21|22)\/Understanding\/[^/]+\.html$/.test(pathname)) return {};
  const contentSelector = 'main#main.standalone-resource__main';
  const main = doc.querySelector(contentSelector);
  if (!main) return {};
  // Defuddle correctly removes generic <aside> as page chrome, but here these
  // specific asides are examples nested within the glossary definition.
  for (const aside of main.querySelectorAll('#glossary details aside.example')) {
    const block = doc.createElement('div');
    while (aside.firstChild) block.appendChild(aside.firstChild);
    aside.replaceWith(block);
  }
  return { contentSelector, removeLowScoring: false };
}
