// The empty page everyone meets first on a new account: what the page is for, and one clear next step.
// emptyPage({ icon, title, text, label, run }): label + run make the button (leave them out when there's nothing to do).
export const createEmptyPage = ({ h, icon }) => ({ icon: name, title, text, label = '', run = null }) =>
  h('div', { class: 'empty-page' },
    name ? h('div', { class: 'empty-page-art', 'aria-hidden': 'true' }, icon(name)) : null,
    h('h3', {}, title),
    text ? h('p', {}, text) : null,
    label && run ? h('button', { type: 'button', class: 'chip primary empty-page-go', onclick: run }, label) : null);
