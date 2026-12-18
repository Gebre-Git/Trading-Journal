# Database tasks

- Consult `docs/schema.md` first. Locate headings with `rg -n '^## ' docs/schema.md` and read only relevant sections. A pending snapshot describes local setup, not verified live state.
- Inspect only the relevant migrations when the snapshot lacks necessary detail, such as a function body, or when changing SQL.
- Keep ordered migrations and `supabase/setup.sql` synchronized. Update the object lists in `supabase/export-schema.sql` when scope changes.
- Never manually edit generated schema documentation. Replace the entire file with the export result.
- After database changes, remind the user to run `supabase/export-schema.sql` in Supabase SQL Editor after applying migrations and replace `docs/schema.md` with the single Markdown cell.
