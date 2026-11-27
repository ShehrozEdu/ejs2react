import { Fragment } from "react";
import Head from "./partials/Head";
import Header from "./partials/Header";
import PostCard from "./partials/PostCard";
import Footer from "./partials/Footer";

export type IndexProps = {
  menu: {
    href: string;
    label: string | number;
  }[];
  posts: {
    author: string | number;
    date: string | number;
    excerpt: string | number;
    slug: string;
    title: string | number;
  }[];
  siteName: string | number;
  user?: {
    name: string | number;
  };
  year: string | number;
};

export default function Index(props: IndexProps) {
  const { menu, posts, siteName, user, year } = props;

  return (
    <html lang="en">
      <Head {...props} title="Home" />
      <body>
        <Header {...props} current="/" />
        <main className="container">
          <h1>Latest posts</h1>
          {posts.length === 0 ? (
            <p className="empty">No posts yet. Check back soon!</p>
          ) : (
            posts.map((post, index) => (
              <Fragment key={index}>
                <PostCard {...props} post={post} />
              </Fragment>
            ))
          )}
        </main>
        <Footer {...props} />
      </body>
    </html>
  );
}
