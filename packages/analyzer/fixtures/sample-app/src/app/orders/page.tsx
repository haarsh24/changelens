export default async function OrdersPage() {
  const orders = await fetch("/api/orders").then((r) => r.json());
  return <ul>{orders.length}</ul>;
}
