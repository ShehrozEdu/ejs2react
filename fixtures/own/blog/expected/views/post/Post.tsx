export type PostProps = {
  comments: {
    author: string | number;
    id: string;
    text: string | number;
  }[];
  post: {
    html: string | number;
    tags: string[];
    title: string | number;
  };
};

export default function Post(props: PostProps) {
  const { comments, post } = props;

  return (
    <article className="post">
      <h1>{post.title}</h1>
      {post.tags.length > 0 ? (
        <ul className="tags">
          {Array.from(post.tags).map((tag, index) => (
            <li key={index}>
              <a href={`/tags/${tag ?? ""}`}>#{tag}</a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="body" dangerouslySetInnerHTML={{ __html: post.html }} />
      <section className="comments">
        <h2>{comments.length} comments</h2>
        {comments.map((c, i) => (
          <div
            key={i}
            className={`comment ${i % 2 === 0 ? "even" : "odd"}`}
            id={`c${c.id ?? ""}`}
          >
            <strong>{c.author}</strong>
            <p>{c.text}</p>
          </div>
        ))}
      </section>
    </article>
  );
}
