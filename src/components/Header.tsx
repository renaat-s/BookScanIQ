import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Menu, LogOut, Trash2, ChevronDown, Settings, LayoutDashboard, Brain, ScanLine } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import logoImage from "@/assets/InvoiceIQ_Logo.png";
import { useAuth } from "@/contexts/AuthContext";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { useLowCogMode } from "@/contexts/LowCogModeContext";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { AgentButton, AgentLine } from "@/components/agent/AgentParts";
import ThemeToggle from "@/components/ThemeToggle";
import { toast } from "sonner";

const publicLinks = [
  { to: "/about-invoiceiq", label: "The solution" },
  { to: "/pricing", label: "Pricing" },
  { to: "/faq", label: "FAQ" },
  { to: "/about", label: "About" },
];

const Header = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signInWithGoogle, signOut, deleteAccount, loading } = useAuth();
  const { lowCog, toggleLowCog } = useLowCogMode();
  const { available: agent } = useAgentAssist();
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  // Warm the lazy Dashboard chunk as soon as an authenticated header appears.
  // This keeps the current page painted during the first navigation after a refresh.
  useEffect(() => {
    if (user) void import("@/pages/Dashboard");
  }, [user]);

  const openDashboard = async () => {
    await import("@/pages/Dashboard");
    navigate("/dashboard");
  };

  const handleSignIn = async () => {
    await signInWithGoogle();
  };

  const handleSignOut = async () => {
    await signOut();
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    const { error } = await deleteAccount();
    setDeleting(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Your account has been deleted.");
      navigate("/");
    }
  };

  const isActive = (path: string) => location.pathname === path;
  const navLink = (path: string) =>
    `whitespace-nowrap rounded-md px-1.5 py-2 text-[15px] xl:px-2.5 font-medium transition-colors hover:bg-accent hover:text-accent-foreground ${
      isActive(path) ? "text-primary" : "text-foreground"
    }`;
  const sheetItem =
    "flex w-full items-center gap-3 rounded-md px-3 py-3 text-left text-base font-medium transition-colors hover:bg-accent hover:text-accent-foreground";

  return (
    <header className="sticky top-0 z-50 border-b bg-background">
      <nav aria-label="Main" className="container mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex h-16 items-center gap-3 sm:gap-4">
          <Link to="/" aria-label="BookScanIQ" className="flex min-w-0 shrink-0 items-center gap-2.5">
            <img src={logoImage} alt="" className="h-8 w-8 shrink-0 rounded-md" />
            <span className={`text-lg font-semibold tracking-tight ${agent ? "max-[360px]:hidden max-[430px]:[.low-cog_&]:hidden lg:max-xl:[.low-cog_&]:hidden" : ""}`}>BookScanIQ</span>
          </Link>

          <div className="hidden flex-1 items-center lg:flex">
            {user && (
              <Link
                to="/dashboard"
                aria-current={isActive("/dashboard") ? "page" : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  void openDashboard();
                }}
                className={navLink("/dashboard")}
              >
                Dashboard
              </Link>
            )}
            {user && (
              <Link
                to="/detect-invoices"
                aria-current={isActive("/detect-invoices") ? "page" : undefined}
                className={navLink("/detect-invoices")}
              >
                Scan inbox
              </Link>
            )}
            {publicLinks.map(({ to, label }) => (
              <Link key={to} to={to} aria-current={isActive(to) ? "page" : undefined} className={navLink(to)}>
                {label}
              </Link>
            ))}
          </div>

          <AgentButton className="ml-auto lg:ml-0" />
          <div className="hidden items-center gap-1 lg:flex">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => toggleLowCog()}
              aria-label="Neurodivergent Mode"
              aria-pressed={lowCog}
              title={lowCog ? "Neurodivergent Mode: ON" : "Neurodivergent Mode: OFF"}
              className={lowCog ? "bg-accent text-accent-foreground" : ""}
            >
              <Brain className="!size-5" />
            </Button>
            <ThemeToggle />
            {loading ? (
              <span className="w-24" aria-hidden="true" />
            ) : user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="ml-2">
                    Account
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <p className="truncate px-2 py-1.5 text-sm text-muted-foreground">{user.email}</p>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void openDashboard()}>
                    <LayoutDashboard className="mr-2 h-4 w-4" /> Dashboard
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate("/settings")}>
                    <Settings className="mr-2 h-4 w-4" /> Settings
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleSignOut}>
                    <LogOut className="mr-2 h-4 w-4" /> Sign out
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" /> Delete account
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button className="ml-2" onClick={handleSignIn}>Sign in</Button>
            )}
          </div>

          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className={`-mr-2 shrink-0 lg:hidden ${agent ? "" : "ml-auto"}`} aria-label="Open menu">
                <Menu className="!size-6" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-80 max-w-[88vw] overflow-y-auto">
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <SheetDescription className="sr-only">Site pages, display settings and account</SheetDescription>
              <div className="mt-8 flex flex-col">
                {user && (
                  <SheetClose asChild>
                    <button onClick={() => void openDashboard()} className={sheetItem}>
                      <LayoutDashboard className="h-5 w-5" /> Dashboard
                    </button>
                  </SheetClose>
                )}
                {user && (
                  <SheetClose asChild>
                    <Link to="/detect-invoices" aria-current={isActive("/detect-invoices") ? "page" : undefined} className={sheetItem}>
                      <ScanLine className="h-5 w-5" /> Scan inbox
                    </Link>
                  </SheetClose>
                )}
                {publicLinks.map(({ to, label }) => (
                  <SheetClose asChild key={to}>
                    <Link to={to} aria-current={isActive(to) ? "page" : undefined} className={sheetItem}>{label}</Link>
                  </SheetClose>
                ))}
                <div className="my-3 border-t" />
                <div className="flex items-center justify-between px-3 py-2">
                  <span>Theme</span>
                  <ThemeToggle variant="outline" />
                </div>
                <div className="flex items-center justify-between gap-3 px-3 py-2">
                  <span>Neurodivergent Mode</span>
                  <Button
                    variant={lowCog ? "default" : "outline"}
                    size="sm"
                    onClick={() => toggleLowCog()}
                    aria-label="Neurodivergent Mode"
                    aria-pressed={lowCog}
                  >
                    {lowCog ? "On" : "Off"}
                  </Button>
                </div>
                <div className="my-3 border-t" />
                {user ? (
                  <>
                    <SheetClose asChild>
                      <button onClick={() => navigate("/settings")} className={sheetItem}>
                        <Settings className="h-5 w-5" /> Settings
                      </button>
                    </SheetClose>
                    <SheetClose asChild>
                      <button onClick={handleSignOut} className={sheetItem}>
                        <LogOut className="h-5 w-5" /> Sign out
                      </button>
                    </SheetClose>
                    <SheetClose asChild>
                      <button onClick={() => setDeleteDialogOpen(true)} className={`${sheetItem} text-destructive`}>
                        <Trash2 className="h-5 w-5" /> Delete account
                      </button>
                    </SheetClose>
                  </>
                ) : (
                  <Button size="lg" onClick={handleSignIn}>Sign in with Google</Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>
      <AgentLine />

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              This action is permanent and cannot be undone. All your data, including scan history and profile information, will be permanently removed. Any BookScanIQ subscription is cancelled straight away and you won't be billed again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAccount}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting..." : "Yes, delete my account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
};

export default Header;
