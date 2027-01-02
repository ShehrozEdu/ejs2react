export type LoginProps = {
  message: string | number;
};

export default function Login(props: LoginProps) {
  const { message } = props;

  const headTitle = "Authentication Example";
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{headTitle}</title>
        <style
          dangerouslySetInnerHTML={{
            __html: `
      body {
        padding: 50px;
        font: 13px Helvetica, Arial, sans-serif;
      }
      .error {
          color: red;
      }
      .success {
          color: green;
      }
    `,
          }}
        />
      </head>
      <body>
        <h1>Login</h1>
        <span
          data-ejs2react-raw=""
          style={{ display: "contents" }}
          dangerouslySetInnerHTML={{ __html: message }}
        />{" "}
        Try accessing <a href="/restricted">/restricted</a>, then authenticate
        with "tj" and "foobar".
        <form method="post" action="/login">
          <p>
            <label htmlFor="username">Username:</label>{" "}
            <input type="text" name="username" id="username" />
          </p>
          <p>
            <label htmlFor="password">Password:</label>{" "}
            <input type="text" name="password" id="password" />
          </p>
          <p>
            <input type="submit" value="Login" />
          </p>
        </form>
      </body>
    </html>
  );
}
