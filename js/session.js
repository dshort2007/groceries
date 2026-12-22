// Who is using the app on this device. Set once, when it opens.
//   member  - a parent: everything
//   kid     - a child's login: their day, to-dos, calendar and allowance
//   display - the kitchen display's login: the board only
// Kid and display logins are limited by the database itself (see
// supabase/setup-kids.sql); this just picks what to draw.
export const session = { role: 'member', name: '' };
