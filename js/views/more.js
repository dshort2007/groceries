// The "More" tab: tools that don't need a tab of their own.

import { h, rerender } from '../ui.js';
import { renderGroceries } from './groceries.js';
import { renderMeals } from './meals.js';
import { renderTasks } from './tasks.js';
import { renderSideJob, sideJobSettings } from './sidejob.js';
import { renderReports } from './reports.js';
import { renderBackup } from './backup.js';
import { renderAlerts } from './alerts.js';

let section = 'groceries';
// Lets another page open More on a particular section.
export const openSection = (id) => { section = id; };

// Everything under More. On a wide screen each of these also gets its own
// place in the sidebar (see app.js), so it's one click away.
export const moreSections = () => [
  ['groceries', 'Groceries', renderGroceries],
  ['meals', 'Meals', renderMeals],
  ['tasks', 'To do', renderTasks],
  ['reports', 'Reports', renderReports],
  ['sidejob', sideJobSettings().name, renderSideJob],
  ['alerts', 'Alerts', renderAlerts],
  ['backup', 'Backup', renderBackup],
];
export const currentSection = () => section;

export function renderMore() {
  const sections = moreSections();
  return [
    h(
      'div',
      { class: 'subtabs sections' },
      sections.map(([id, label]) => h('button', { class: id === section ? 'on' : null, onclick: () => { section = id; rerender(); } }, label))
    ),
    ...sections.find(([id]) => id === section)[2](),
  ];
}
