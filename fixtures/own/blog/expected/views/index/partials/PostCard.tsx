export type PostCardProps = {
  post: {
    author: string | number;
    date: string | number;
    excerpt: string | number;
    slug: string;
    title: string | number;
  };
};

export default function PostCard(props: PostCardProps) {
  const { post } = props;

  return (
    <article className="post-card">
      <h2>
        <a href={`/posts/${post.slug ?? ""}`}>{post.title}</a>
      </h2>
      <p className="meta">
        {post.author} &middot; {post.date}
      </p>
      <p>{post.excerpt}</p>
    </article>
  );
}
