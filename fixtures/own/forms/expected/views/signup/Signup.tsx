export type SignupProps = {
  errors: {
    msg: string | number;
  }[];
  form: {
    about: string | number;
    email: string;
  };
  plans: {
    id: string;
    name: string | number;
    price: string | number;
  }[];
};

export default function Signup(props: SignupProps) {
  const { errors, form, plans } = props;

  return (
    <form className="signup" action="/signup" method="post" noValidate>
      {errors.length > 0 ? (
        <div className="alert alert-danger" role="alert">
          <ul>
            {errors.map((e, index) => (
              <li key={index}>{e.msg}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <label htmlFor="email">Email</label>{" "}
      <input
        type="email"
        id="email"
        name="email"
        defaultValue={form.email ?? ""}
        required
        autoFocus
      />{" "}
      <label htmlFor="plan">Plan</label>{" "}
      <select id="plan" name="plan">
        {plans.map((p, index) => (
          <option key={index} value={p.id ?? ""}>
            {p.name} ({p.price})
          </option>
        ))}
      </select>{" "}
      <label>
        <input type="checkbox" name="terms" defaultChecked /> I accept the terms
      </label>{" "}
      <textarea name="about" rows={3} defaultValue={`${form.about ?? ""}`} />{" "}
      <button type="submit" className="btn btn-primary" tabIndex={1}>
        Create account
      </button>
    </form>
  );
}
