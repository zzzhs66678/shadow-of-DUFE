// Framework-only Link is replaced at the build boundary; page JSX stays shared.
export default function Link({ href, prefetch: _prefetch, ...props }) {
  return <a href={href} {...props} />;
}
