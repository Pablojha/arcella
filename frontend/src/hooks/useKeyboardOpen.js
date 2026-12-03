import { useSyncExternalStore } from 'react';

const TYPING = /^(INPUT|TEXTAREA|SELECT)$/;
const NOT_TYPING = /^(checkbox|radio|button|submit|reset|file|range|color|image)$/;

const typing = () => {
  const element = document.activeElement;
  return Boolean(element && (element.isContentEditable || (TYPING.test(element.tagName) && !NOT_TYPING.test(element.type))));
};

// The visible height with no keyboard showing, per orientation: the keyboard is open when the view is well below it.
let tallest = 0;

function keyboardOpen() {
  if (!typing()) return false;
  if (document.documentElement.hasAttribute('data-native-keyboard')) return true;
  const height = window.visualViewport?.height ?? window.innerHeight;
  tallest = Math.max(tallest, height);
  return height < tallest - 120;
}

function subscribe(onChange) {
  // Focus moving from one field to the next passes through "nothing focused"; wait a moment so bars don't flicker.
  const later = () => setTimeout(onChange, 60);
  const reset = () => {
    tallest = 0;
    onChange();
  };
  document.addEventListener('focusin', onChange);
  document.addEventListener('focusout', later);
  window.visualViewport?.addEventListener('resize', onChange);
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', reset);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-native-keyboard'] });
  return () => {
    document.removeEventListener('focusin', onChange);
    document.removeEventListener('focusout', later);
    window.visualViewport?.removeEventListener('resize', onChange);
    window.removeEventListener('resize', onChange);
    window.removeEventListener('orientationchange', reset);
    observer.disconnect();
  };
}

/**
 * True while an on-screen keyboard is open over a text field, so bars pinned to the bottom of the screen (the tab bar)
 * step aside instead of riding up on top of the keyboard and covering what's being typed.
 */
export const useKeyboardOpen = () => useSyncExternalStore(subscribe, keyboardOpen, () => false);
