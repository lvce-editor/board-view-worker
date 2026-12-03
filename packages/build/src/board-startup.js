const root = document.documentElement

const revealBoard = () => {
  if (!document.querySelector('.Workbench.AiNativeLayout .BoardView')) return
  root.removeAttribute('data-board-starting')
  observer.disconnect()
}

const observer = new MutationObserver(revealBoard)
observer.observe(root, {
  attributeFilter: ['class'],
  attributes: true,
  childList: true,
  subtree: true,
})
revealBoard()
