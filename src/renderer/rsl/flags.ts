/**
 * Inline SVG flags (Windows does not draw emoji flags). Simplified, 3:2,
 * decorative only — the language name is always shown next to the flag.
 */
const W = 'width="20" height="14" viewBox="0 0 30 20" aria-hidden="true" focusable="false"';
const tri = (a: string, b: string, c: string, vertical = true) => vertical
  ? `<svg ${W}><rect width="10" height="20" fill="${a}"/><rect x="10" width="10" height="20" fill="${b}"/><rect x="20" width="10" height="20" fill="${c}"/></svg>`
  : `<svg ${W}><rect width="30" height="6.67" fill="${a}"/><rect y="6.67" width="30" height="6.67" fill="${b}"/><rect y="13.33" width="30" height="6.67" fill="${c}"/></svg>`;

export const FLAGS: Record<string, string> = {
  gb: `<svg ${W}><rect width="30" height="20" fill="#012169"/><path d="M0 0L30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0L30 20M30 0L0 20" stroke="#C8102E" stroke-width="1.6"/><path d="M15 0V20M0 10H30" stroke="#fff" stroke-width="6"/><path d="M15 0V20M0 10H30" stroke="#C8102E" stroke-width="3.4"/></svg>`,
  sa: `<svg ${W}><rect width="30" height="20" fill="#006C35"/><path d="M8 8.2h14" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="1.6 1"/><path d="M8.5 13h12.5l1.5-1" stroke="#fff" stroke-width="1" fill="none"/></svg>`,
  jp: `<svg ${W}><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#BC002D"/></svg>`,
  ph: `<svg ${W}><rect width="30" height="10" fill="#0038A8"/><rect y="10" width="30" height="10" fill="#CE1126"/><path d="M0 0L17.3 10L0 20Z" fill="#fff"/><circle cx="6" cy="10" r="2.2" fill="#FCD116"/></svg>`,
  bd: `<svg ${W}><rect width="30" height="20" fill="#006A4E"/><circle cx="13.5" cy="10" r="6" fill="#F42A41"/></svg>`,
  pk: `<svg ${W}><rect width="30" height="20" fill="#01411C"/><rect width="7.5" height="20" fill="#fff"/><circle cx="19" cy="10" r="5.2" fill="#fff"/><circle cx="20.6" cy="8.8" r="4.4" fill="#01411C"/><circle cx="22.6" cy="7.6" r="1.1" fill="#fff"/></svg>`,
  ru: tri('#fff', '#0039A6', '#D52B1E', false),
  in: `<svg ${W}><rect width="30" height="6.67" fill="#FF9933"/><rect y="6.67" width="30" height="6.67" fill="#fff"/><rect y="13.33" width="30" height="6.67" fill="#138808"/><circle cx="15" cy="10" r="2.4" fill="none" stroke="#000080" stroke-width=".7"/></svg>`,
  cn: `<svg ${W}><rect width="30" height="20" fill="#DE2910"/><path d="M5 3l1.2 3.6H10L7 8.8l1.1 3.6L5 10.2 1.9 12.4 3 8.8 0 6.6h3.8z" fill="#FFDE00"/></svg>`,
  kr: `<svg ${W}><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="4.6" fill="#CD2E3A"/><path d="M10.4 10a4.6 4.6 0 0 0 9.2 0a2.3 2.3 0 0 0-4.6 0a2.3 2.3 0 0 1-4.6 0z" fill="#0047A0"/><g stroke="#000" stroke-width="1"><path d="M4 4.5l3 2M4 15.5l3-2M26 4.5l-3 2M26 15.5l-3-2"/></g></svg>`,
  id: `<svg ${W}><rect width="30" height="10" fill="#CE1126"/><rect y="10" width="30" height="10" fill="#fff"/></svg>`,
  my: `<svg ${W}><rect width="30" height="20" fill="#fff"/><g fill="#CC0001"><rect width="30" height="1.43"/><rect y="2.86" width="30" height="1.43"/><rect y="5.71" width="30" height="1.43"/><rect y="8.57" width="30" height="1.43"/><rect y="11.43" width="30" height="1.43"/><rect y="14.29" width="30" height="1.43"/><rect y="17.14" width="30" height="1.43"/></g><rect width="15" height="11.43" fill="#010066"/><circle cx="6.5" cy="5.7" r="3.4" fill="#FC0"/><circle cx="7.6" cy="5.7" r="2.8" fill="#010066"/><circle cx="11.2" cy="5.7" r="1.4" fill="#FC0"/></svg>`,
  tr: `<svg ${W}><rect width="30" height="20" fill="#E30A17"/><circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.3" cy="10" r="4" fill="#E30A17"/><circle cx="17.6" cy="10" r="1.5" fill="#fff"/></svg>`,
  fr: tri('#002395', '#fff', '#ED2939'),
  de: tri('#000', '#DD0000', '#FFCE00', false),
  es: `<svg ${W}><rect width="30" height="20" fill="#AA151B"/><rect y="5" width="30" height="10" fill="#F1BF00"/></svg>`,
  br: `<svg ${W}><rect width="30" height="20" fill="#009C3B"/><path d="M15 2.5L27 10L15 17.5L3 10Z" fill="#FFDF00"/><circle cx="15" cy="10" r="4.2" fill="#002776"/></svg>`,
  it: tri('#009246', '#fff', '#CE2B37'),
};
