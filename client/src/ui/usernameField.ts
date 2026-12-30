import { MAX_NAME_LENGTH } from '../../../shared/src/protocol';
import { generateUsername, loadUsername, parseUsername, saveUsername } from '../services/username';

/** An editable name that saves itself, with a button for a new random one. */
export function createUsernameField(): HTMLElement {
  const field = document.createElement('div');
  field.className = 'field';
  field.innerHTML = `
    <label for="username">Your name</label>
    <div class="field-row">
      <input id="username" type="text" maxlength="${MAX_NAME_LENGTH}" autocomplete="off" spellcheck="false" />
      <button type="button" class="button quiet">New name</button>
    </div>`;

  const input = field.querySelector('input')!;
  input.value = loadUsername();
  input.addEventListener('input', () => {
    const name = parseUsername(input.value);
    if (name) saveUsername(name);
  });
  // An empty name isn't saved, so go back to the last one that was.
  input.addEventListener('blur', () => {
    if (!parseUsername(input.value)) input.value = loadUsername();
  });
  field.querySelector('button')!.addEventListener('click', () => {
    input.value = generateUsername();
    saveUsername(input.value);
  });
  return field;
}
