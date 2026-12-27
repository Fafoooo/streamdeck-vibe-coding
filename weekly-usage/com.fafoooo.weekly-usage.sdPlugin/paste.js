// Runs in `osascript -l JavaScript`: pastes the text into the app in front, like Cmd+V, and puts the clipboard back.
ObjC.import('AppKit')
ObjC.bindFunction('CGRequestPostEventAccess', ['bool', []])
ObjC.bindFunction('CGEventCreateKeyboardEvent', ['id', ['id', 'unsigned short', 'bool']])
ObjC.bindFunction('CGEventSetFlags', ['void', ['id', 'unsigned long long']])
ObjC.bindFunction('CGEventPost', ['void', ['unsigned int', 'id']])

const V = 9 // the key code, the same on QWERTY, QWERTZ and AZERTY
const COMMAND = 1 << 20
const READ_S = 1 // time a busy app in front gets to read the clipboard, before the old content is back

function copyOf(item) {
  const copy = $.NSPasteboardItem.alloc.init
  for (const type of item.types.js) {
    const data = item.dataForType(type)
    if (!data.isNil()) copy.setDataForType(data, type)
  }
  return copy
}

function press(isDown) {
  const event = $.CGEventCreateKeyboardEvent($(), V, isDown)
  $.CGEventSetFlags(event, COMMAND)
  $.CGEventPost(0, event)
}

function run([text]) {
  // Without the permission macOS drops the key press silently. This also makes it ask, once.
  if (!$.CGRequestPostEventAccess()) throw new Error('no permission to press keys (Accessibility)')
  const board = $.NSPasteboard.generalPasteboard
  const saved = board.pasteboardItems.js.map(copyOf)
  board.clearContents
  board.setStringForType(text, $.NSPasteboardTypeString)
  const { changeCount } = board
  press(true)
  press(false)
  delay(READ_S)
  if (board.changeCount !== changeCount) return
  board.clearContents
  board.writeObjects($(saved))
}
