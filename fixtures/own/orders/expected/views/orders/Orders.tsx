export type OrdersProps = {
  orders: {
    amount: number;
    customer: string | number;
    status: string;
  }[];
};

export default function Orders(props: OrdersProps) {
  const { orders } = props;

  const total = orders.reduce((sum, o) => sum + o.amount, 0);
  return (
    <table className="orders">
      <thead>
        <tr>
          <th>#</th>
          <th>Customer</th>
          <th>Status</th>
          <th className="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((__item, i) => (
          <tr key={i} className={orders[i]!.amount > 100 ? "big" : ""}>
            <td>{i + 1}</td>
            <td>{orders[i]!.customer}</td>
            <td>
              {orders[i]!.status === "paid" ? (
                <span className="badge ok">Paid</span>
              ) : orders[i]!.status === "pending" ? (
                <span className="badge wait">Pending</span>
              ) : (
                <span className="badge">Unknown</span>
              )}
            </td>
            <td className="num">{orders[i]!.amount.toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={3}>Total</td>
          <td className="num">{total.toFixed(2)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
