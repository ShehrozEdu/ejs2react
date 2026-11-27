import { Fragment } from "react";

export type IndexProps = {
  posts: {
    body: string | number;
    title: string | number;
  }[];
  title: string | number;
};

export default function Index(props: IndexProps) {
  const { posts, title } = props;

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <h1>Posts</h1>
        <dl id="posts">
          {posts.map((post, index) => (
            <Fragment key={index}>
              <dt>{post.title}</dt>
              <dd>{post.body}</dd>
            </Fragment>
          ))}
        </dl>
      </body>
    </html>
  );
}
