// Reports and collection omit posts in the trash until restore (ADR-107).
export const visiblePublication = `exists (
    select 1 from posts
    where posts.project_id = publications.project_id
      and posts.id = publications.post_id
      and posts.deleted_at is null
)`
