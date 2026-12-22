import type { ReactNode } from "react";

/** Title block shared by every inner page. */
const PageHeader = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className="container mx-auto max-w-6xl px-4 pb-10 pt-12 sm:px-6 sm:pb-14 sm:pt-20">
    <h1 className="max-w-[18em] text-4xl font-semibold leading-[1.05] sm:text-[3.25rem]">{title}</h1>
    {children && <div className="mt-5 max-w-[38em] text-lg text-muted-foreground">{children}</div>}
  </header>
);

export default PageHeader;
