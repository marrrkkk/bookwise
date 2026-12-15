interface GoodFixtureProps {
  label: string;
}

export function GoodFixture({ label }: GoodFixtureProps) {
  return (
    <div className="bg-surface p-4 text-primary">
      <p>Bookwise</p>
      <button type="button">{label}</button>
      <label htmlFor="found-good-email">Email</label>
      <input id="found-good-email" type="email" autoComplete="email" />
    </div>
  );
}
