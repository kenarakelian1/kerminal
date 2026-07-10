// First-run "getting started" guide: a welcome modal with a carousel of slides.
// Auto-opens once (until dismissed), reopenable from the titlebar ? button or the
// Settings drawer. Action slides close the modal and open the relevant drawer by
// delegating to the existing titlebar buttons.
import { createCarousel } from './carousel.js'

const api = window.kerminal

// action.target is the id of an existing titlebar button to click after closing.
const SLIDES = [
  {
    icon: 'K_',
    title: 'Welcome to Kerminal',
    body: 'A Windows terminal built for AI coding. Here’s a 20-second tour of what it can do.',
    bullets: ['Themes & transparency', 'Clickable links', 'Image & text paste', 'Cross-machine settings sync']
  },
  {
    icon: '\u{1F3A8}',
    title: 'Make it yours',
    body: 'Pick a theme, tune transparency and acrylic blur, and set your font and cursor.',
    action: { label: 'Open theme settings →', target: 'btn-settings' }
  },
  {
    icon: '⚡',
    title: 'Work faster',
    body: 'Click a URL to open it in your browser. Paste images or text with Ctrl+V. Drag files onto the terminal to insert their paths.'
  },
  {
    icon: '\u{1F504}',
    title: 'Sync across machines',
    body: 'Keep your settings in sync across computers through a private Git repo — point it at a config repo and enroll each machine.',
    action: { label: 'Set up sync →', target: 'btn-sync' }
  },
  {
    icon: '✅',
    title: 'You’re all set',
    body: 'Reopen this guide anytime from the ? button in the titlebar or from Settings. Happy hacking.'
  }
]

let carousel = null
let els = null

const q = (id) => document.getElementById(id)

export function initGuide({ shouldAutoOpen = false } = {}) {
  els = {
    overlay: q('guide-overlay'),
    icon: q('guide-icon'),
    title: q('guide-title'),
    body: q('guide-body'),
    action: q('guide-action'),
    dots: q('guide-dots'),
    back: q('guide-back'),
    next: q('guide-next'),
    skip: q('guide-skip'),
    close: q('guide-close')
  }
  if (!els.overlay) return
  carousel = createCarousel(SLIDES.length)

  els.next.addEventListener('click', () => {
    if (carousel.isLast) return closeGuide()
    carousel.next(); render()
  })
  els.back.addEventListener('click', () => { carousel.prev(); render() })
  els.skip.addEventListener('click', closeGuide)
  els.close.addEventListener('click', closeGuide)
  els.action.addEventListener('click', () => {
    const target = SLIDES[carousel.index].action?.target
    closeGuide()
    if (target) q(target)?.click()
  })
  els.overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeGuide() })

  // Both reopen paths.
  q('btn-guide')?.addEventListener('click', openGuide)
  q('btn-guide-open')?.addEventListener('click', openGuide)

  if (shouldAutoOpen) openGuide()
}

export function openGuide() {
  if (!els) return
  carousel.goto(0)
  els.overlay.classList.remove('hidden')
  render()
  els.overlay.querySelector('.guide-modal')?.focus()
}

export function closeGuide() {
  if (!els) return
  els.overlay.classList.add('hidden')
  api.guide?.markSeen?.() // fire-and-forget; failure just means it may show again
}

function render() {
  const slide = SLIDES[carousel.index]
  els.icon.textContent = slide.icon
  els.title.textContent = slide.title

  const p = document.createElement('p')
  p.textContent = slide.body
  els.body.replaceChildren(p)
  if (slide.bullets) {
    const ul = document.createElement('ul')
    for (const b of slide.bullets) {
      const li = document.createElement('li')
      li.textContent = b
      ul.appendChild(li)
    }
    els.body.appendChild(ul)
  }

  if (slide.action) {
    els.action.textContent = slide.action.label
    els.action.classList.remove('hidden')
  } else {
    els.action.classList.add('hidden')
  }

  els.back.classList.toggle('hidden', carousel.isFirst)
  els.next.textContent = carousel.isLast ? 'Start using Kerminal' : 'Next ›'

  const dots = []
  for (let d = 0; d < carousel.count; d++) {
    const dot = document.createElement('span')
    dot.className = 'guide-dot' + (d === carousel.index ? ' active' : '')
    dots.push(dot)
  }
  els.dots.replaceChildren(...dots)
}
