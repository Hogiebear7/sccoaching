import type { Metadata } from "next";

import { LoginForm } from "./LoginForm";

// /login is the member login; /login?for=business is the business login (the same sign-in, but a staff or admin account lands in the staff area).
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ for?: string }> }): Promise<Metadata> {
  const business = (await searchParams).for === "business";
  return business
    ? { title: "Business login — S&C Performance Coaching", description: "Sign in to run your gym on the S&C platform." }
    : {};
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
  const business = (await searchParams).for === "business";
  return <LoginForm business={business} />;
}
