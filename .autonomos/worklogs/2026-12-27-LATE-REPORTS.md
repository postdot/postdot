# Late posts in project reports

A missed deadline left the failure count at zero. After a person set a new time for a missed retry, the report still counted it as a pending retry. Both cases failed with the real worker and report before the fix.

The report now counts a late stop as a failed publication. It keeps past attempts and ends the pending retry. The analytics and late post suites passed on SQLite and PostgreSQL.
