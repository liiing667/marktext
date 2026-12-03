import { MenuItem, ipcMain, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import log from 'electron-log'
import { isOsx } from '../../config'
import { addToDictionary } from '../../spellchecker'
import { SEPARATOR } from './menuItems'
import { t } from '../../i18n'

/**
 * Build the spell checker menu depending on input.
 *
 * @param isMisspelled Whether a the selected word is misspelled.
 * @param misspelledWord The selected word.
 * @param wordSuggestions Suggestions for `selectedWord`.
 * @param token Identifies the menu session that opened this word; echoed back
 *              with the replacement so the renderer can reject stale clicks.
 */
export default (
  isMisspelled: boolean,
  misspelledWord: string | undefined,
  wordSuggestions: string[] | undefined,
  token?: number
): (MenuItem | MenuItemConstructorOptions)[] => {
  const spellingSubmenu: (MenuItem | MenuItemConstructorOptions)[] = []

  spellingSubmenu.push(
    new MenuItem({
      label: t('contextMenu.changeLanguage'),
      // NB: On macOS the OS spell checker is used and will detect the language automatically.
      visible: !isOsx,
      click(_menuItem, targetWindow) {
        if (targetWindow) {
          ;(targetWindow as BrowserWindow).webContents.send('mt::spelling-show-switch-language')
        }
      }
    })
  )

  if (isMisspelled && misspelledWord) {
    spellingSubmenu.push({
      label: t('contextMenu.addToDictionary'),
      click(_menuItem, targetWindow) {
        if (!targetWindow) return
        const win = targetWindow as BrowserWindow
        if (!addToDictionary(win, misspelledWord)) {
          log.error(`Error while adding "${misspelledWord}" to dictionary.`)
          return
        }
        // Need to notify Chromium to invalidate the spelling underline.
        win.webContents.replaceMisspelling(misspelledWord)
      }
    })

    if (wordSuggestions && wordSuggestions.length > 0) {
      spellingSubmenu.push(SEPARATOR)
      for (const word of wordSuggestions) {
        spellingSubmenu.push({
          label: word,
          click(_menuItem, targetWindow) {
            if (targetWindow) {
              const payload: { word: string; replacement: string; token?: number } = {
                word: misspelledWord,
                replacement: word
              }
              if (token !== undefined) payload.token = token
              ;(targetWindow as BrowserWindow).webContents.send(
                'mt::spelling-replace-misspelling',
                payload
              )
            }
          }
        })
      }
    }
  } else {
    spellingSubmenu.push({
      label: t('contextMenu.editDictionary'),
      click() {
        ipcMain.emit('app-create-settings-window', 'editor')
      }
    })
  }
  return spellingSubmenu
}
