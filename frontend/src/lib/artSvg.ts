let artCounter = 0;

export function artSvg(k: string, c?: string, big?: boolean): string {
  const color = /^#[0-9a-f]{6}$/i.test(c || '') ? (c as string) : '#9a5b25';
  artCounter += 1;
  const id = `ag${artCounter}`;
  const shade = `<rect width="400" height="300" fill="url(#${id}d)"/>`;
  let bg = '';
  let body = '';

  if (k === 'barbearia') {
    bg = `<rect width="400" height="300" fill="#1c1917"/>${shade}`;
    body = `<circle cx="240" cy="150" r="115" fill="${color}" opacity=".22"/><rect x="112" y="64" width="44" height="172" rx="22" fill="#f7f4ef"/><path d="M112 96l44-22v22l-44 22zm0 44l44-22v22l-44 22zm0 44l44-22v22l-44 22z" fill="${color}"/><path d="M112 118l44-22v22l-44 22zm0 44l44-22v22l-44 22z" fill="#b42335"/><rect x="106" y="54" width="56" height="14" rx="7" fill="#d4af37"/><rect x="106" y="232" width="56" height="14" rx="7" fill="#d4af37"/><g transform="translate(230 148) rotate(-25)" stroke="#f5efe6" stroke-width="6" fill="none" stroke-linecap="round"><circle cx="-36" cy="-26" r="16"/><circle cx="-36" cy="26" r="16"/><path d="M-21-20 48 20M-21 20 48-20"/></g>`;
  } else if (k === 'salao') {
    bg = `<rect width="400" height="300" fill="#3a2330"/>${shade}`;
    body = `<circle cx="235" cy="140" r="120" fill="${color}" opacity=".28"/><ellipse cx="205" cy="154" rx="76" ry="96" fill="#f7ece4" stroke="#e4c2a8" stroke-width="6"/><ellipse cx="205" cy="154" rx="64" ry="84" fill="url(#${id}g)"/><path d="M168 118c18-16 40-18 54-6" stroke="#fff" stroke-opacity=".5" stroke-width="5" stroke-linecap="round" fill="none"/><rect x="275" y="138" width="42" height="82" rx="10" fill="${color}"/><rect x="285" y="106" width="22" height="34" rx="5" fill="#e8d4c3"/><rect x="291" y="92" width="10" height="16" rx="3" fill="#fff"/>`;
  } else if (k === 'estetica') {
    bg = `<rect width="400" height="300" fill="#1b3a36"/>${shade}`;
    body = `<circle cx="205" cy="150" r="112" fill="${color}" opacity=".25"/><ellipse cx="205" cy="212" rx="95" ry="26" fill="#2b2d30"/><ellipse cx="205" cy="176" rx="72" ry="22" fill="#3a3d42"/><ellipse cx="205" cy="146" rx="52" ry="17" fill="#4f545b"/><path d="M126 112c38-42 98-22 108 24-44 8-88-4-108-24z" fill="#7dc4ad" opacity=".9"/><path d="M276 98c-28-24-66-10-72 24 28 4 58-6 72-24z" fill="#a8decb" opacity=".8"/><circle cx="205" cy="108" r="18" fill="#f4d5b2" opacity=".9"/>`;
  } else if (k === 'servicos') {
    bg = `<rect width="400" height="300" fill="#1e293b"/>${shade}`;
    body = `<circle cx="220" cy="150" r="110" fill="${color}" opacity=".24"/><rect x="110" y="72" width="180" height="156" rx="18" fill="#fff" opacity=".95"/><rect x="110" y="72" width="180" height="42" rx="18" fill="${color}"/><circle cx="152" cy="93" r="6" fill="#fff"/><circle cx="248" cy="93" r="6" fill="#fff"/><g fill="${color}" opacity=".85"><rect x="136" y="132" width="28" height="22" rx="5"/><rect x="186" y="132" width="28" height="22" rx="5"/><rect x="236" y="132" width="28" height="22" rx="5"/><rect x="136" y="168" width="28" height="22" rx="5"/><rect x="186" y="168" width="28" height="22" rx="5"/></g><circle cx="250" cy="179" r="16" fill="#198754"/><path d="M243 179l5 5 10-10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/>`;
  } else if (k === 'corte') {
    bg = `<rect width="400" height="300" fill="#24201d"/>${shade}`;
    body = `<rect x="88" y="128" width="224" height="34" rx="8" fill="#e5d5be"/><g fill="#24201d">${[0,1,2,3,4,5,6,7,8,9,10,11].map(i=>`<rect x="${98+i*18}" y="144" width="7" height="24" rx="3"/>`).join('')}</g><g transform="translate(205 140) rotate(-18)" stroke="${color}" stroke-width="7" fill="none" stroke-linecap="round"><circle cx="-44" cy="-24" r="18" stroke="#f5efe6"/><circle cx="-44" cy="24" r="18" stroke="#f5efe6"/><path d="M-26-18 58 24" stroke="#f5efe6"/><path d="M-26 18 58-24" stroke="#d4af37"/></g>`;
  } else if (k === 'barba') {
    bg = `<rect width="400" height="300" fill="#2c1e16"/>${shade}`;
    body = `<circle cx="200" cy="150" r="105" fill="${color}" opacity=".26"/><path d="M128 118c0 68 32 108 72 108s72-40 72-108c-22 14-48 16-72 16s-50-2-72-16z" fill="#3a281d"/><path d="M150 112c16-14 34-12 50 0 16-12 34-14 50 0-16 14-34 12-50 2-16 10-34 12-50-2z" fill="#f3e6d3"/><rect x="268" y="84" width="18" height="114" rx="9" fill="#d9a066" transform="rotate(24 277 141)"/><path d="M210 176l74-44 10 16-74 44z" fill="#eceff4"/>`;
  } else if (k === 'cor') {
    bg = `<rect width="400" height="300" fill="#3b2232"/>${shade}`;
    body = `<circle cx="145" cy="145" r="56" fill="${color}"/><circle cx="205" cy="160" r="56" fill="#e6a373" opacity=".88"/><circle cx="255" cy="130" r="50" fill="#f6d5be" opacity=".78"/><rect x="184" y="196" width="42" height="62" rx="8" fill="#fff" opacity=".92"/><path d="M174 196h62l-8-38h-46z" fill="${color}"/>`;
  } else if (k === 'unhas') {
    bg = `<rect width="400" height="300" fill="#402330"/>${shade}`;
    body = `<rect x="132" y="120" width="76" height="104" rx="18" fill="#fff" opacity=".92"/><rect x="142" y="132" width="56" height="80" rx="12" fill="${color}"/><rect x="152" y="66" width="36" height="54" rx="8" fill="#1c1917"/><rect x="228" y="142" width="60" height="82" rx="15" fill="#fff" opacity=".9"/><rect x="236" y="152" width="44" height="62" rx="10" fill="#f08ca4"/><rect x="245" y="96" width="26" height="46" rx="6" fill="#1c1917"/>`;
  } else if (k === 'spa') {
    bg = `<rect width="400" height="300" fill="#1e3c38"/>${shade}`;
    body = `<circle cx="200" cy="150" r="100" fill="${color}" opacity=".25"/><rect x="150" y="114" width="100" height="120" rx="16" fill="#f8f2e8"/><path d="M168 114c0-28 14-48 32-58 18 10 32 30 32 58z" fill="#f8f2e8"/><path d="M200 72c6 12 8 22 0 32-8-10-6-20 0-32z" fill="#f59e0b"/><path d="M150 170h100" stroke="${color}" stroke-width="8"/><circle cx="116" cy="216" r="24" fill="#94d2bd" opacity=".8"/><circle cx="284" cy="216" r="20" fill="#94d2bd" opacity=".65"/>`;
  } else if (k === 'combo') {
    bg = `<rect width="400" height="300" fill="${color}"/>${shade}`;
    body = `<rect x="92" y="84" width="216" height="132" rx="18" fill="#fff" opacity=".95"/><rect x="92" y="84" width="216" height="44" rx="18" fill="#18181b"/><circle cx="128" cy="106" r="9" fill="${color}"/><rect x="148" y="101" width="110" height="10" rx="5" fill="#fff" opacity=".85"/><rect x="116" y="148" width="90" height="12" rx="6" fill="${color}" opacity=".85"/><rect x="116" y="170" width="160" height="10" rx="5" fill="#d4d4d8"/><rect x="116" y="188" width="120" height="10" rx="5" fill="#e4e4e7"/>`;
  } else {
    bg = `<rect width="400" height="300" fill="${color}"/>${shade}`;
    body = `<g fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="2">${[45,85,125,165,205].map(r=>`<circle cx="280" cy="150" r="${r}"/>`).join('')}</g><circle cx="280" cy="150" r="24" fill="#fff" opacity=".2"/>`;
  }

  return `<svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true"><defs><linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7dfd2"/><stop offset="1" stop-color="#cfa68e"/></linearGradient><linearGradient id="${id}d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".48"/></linearGradient></defs>${bg}<g transform="translate(${big && k !== 'padrao' ? 64 : 0} 0)">${body}</g></svg>`;
}
