# kentoabeywardane.github.io

Personal website — static pages. No build step, no dependencies.

```
index.html                 # profile and project list
shepherd2.html             # ShEPhERD-2 project page (interactive 3D figures)
shepherd-score-alignment.html  # ShEPhERD-score alignment demo
assets/css/style.css       # styling for the profile pages (light + dark)
assets/css/shepherd2.css   # styling for the ShEPhERD-2 page
assets/js/*.js             # interactive WebGL viewers (three.js)
assets/data/*.js           # molecular payloads for the viewers
assets/img/*.webp          # project figures
assets/img/shepherd2/      # ShEPhERD-2 page figures
.nojekyll                  # serve files as-is on GitHub Pages
```

## Preview locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Deploy on GitHub Pages

1. Create a public repo named **`kentoabeywardane.github.io`**.
2. `git remote add origin https://github.com/kentoabeywardane/kentoabeywardane.github.io.git && git push -u origin master`
3. Settings → Pages → Source: *Deploy from a branch*, branch `master`, folder `/ (root)`.

The site goes live at `https://kentoabeywardane.github.io` within a minute or two.

Editing notes, the interactive viewers, and how to rebuild their data are in
[`assets/NOTES.md`](assets/NOTES.md).
