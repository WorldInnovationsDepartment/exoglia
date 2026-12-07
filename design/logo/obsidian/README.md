# Obsidian ribbon icon

Obsidian icons are one colour (`currentColor`) on a 100 × 100 viewBox, so the dot is told apart by being solid, not amber.

```ts
import { addIcon } from "obsidian";

addIcon("exoglia", '<path fill="currentColor" d="M31.25 6.25h37.5v37.5h-37.5ZM31.25 50h6.25v6.25h-6.25ZM31.25 62.5h6.25v6.25h-6.25ZM31.25 75h6.25v6.25h-6.25ZM31.25 87.5h6.25v6.25h-6.25ZM37.5 56.25h6.25v6.25h-6.25ZM37.5 68.75h6.25v6.25h-6.25ZM37.5 81.25h6.25v6.25h-6.25ZM43.75 50h6.25v6.25h-6.25ZM43.75 62.5h6.25v6.25h-6.25ZM43.75 75h6.25v6.25h-6.25ZM43.75 87.5h6.25v6.25h-6.25ZM50 56.25h6.25v6.25h-6.25ZM50 68.75h6.25v6.25h-6.25ZM50 81.25h6.25v6.25h-6.25ZM56.25 50h6.25v6.25h-6.25ZM56.25 62.5h6.25v6.25h-6.25ZM56.25 75h6.25v6.25h-6.25ZM56.25 87.5h6.25v6.25h-6.25ZM62.5 56.25h6.25v6.25h-6.25ZM62.5 68.75h6.25v6.25h-6.25ZM62.5 81.25h6.25v6.25h-6.25Z"/>');
this.addRibbonIcon("exoglia", "Exoglia", () => { /* open the Map */ });
```
