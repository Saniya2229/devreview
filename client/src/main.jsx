import { StrictMode, useEffect, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { Login, Dashboard, Repos, History, Nav } from "./pages.jsx";
import Review from "./Review.jsx";
import "./index.css";

const getRoute = () => location.hash.replace(/^#\/?/, "") || "login";

function App() {
  const [route, setRoute] = useState(getRoute);
  const [toast, setToast] = useState("");
  const notify = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast(""), 3500);
  }, []);

  useEffect(() => {
    const onHash = () => { setRoute(getRoute()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const pages = { dashboard: Dashboard, repos: Repos, review: Review, history: History };
  const Page = pages[route];
  return (
    <>
      {Page ? (
        <div className="pg">
          <Nav route={route} />
          <Page notify={notify} />
        </div>
      ) : (
        <Login />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
