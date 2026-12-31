# Slagalica (the quiz)

- `quiz.js`, `quiz.css`: the menu and the games. The website and the app use the same files.
- `data.js`: the questions, written for this project. How to add more is explained at the top of the file.
- `reci.bin`: the word list for the word game, packed as a word graph (about 1.6 million Serbian word forms of 2-12 letters).

## Where the words come from

- hunspell-sr, https://github.com/grakic/hunspell-sr, by Goran Rakic and contributors. Licence used here:
  Creative Commons BY-SA 3.0 (it is also available under LGPL 2.1+ / MPL 1.1+ / GPL 2+).
- spisak-srpskih-reci, https://github.com/turanjanin/spisak-srpskih-reci, published under CC0 1.0; it combines several free lists.

Changes: only lower-case words of 2-12 letters were kept, in Latin script, and stored in a compact form.
`reci.bin` is shared under Creative Commons BY-SA 3.0, https://creativecommons.org/licenses/by-sa/3.0/
