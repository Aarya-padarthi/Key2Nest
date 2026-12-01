import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card empty">
      <b>Not found</b>
      This record does not exist, or your role does not have access to it.
      <div style={{ marginTop: 14 }}><Link className="btn" href="/">Back to home</Link></div>
    </div>
  );
}
