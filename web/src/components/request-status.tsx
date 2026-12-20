export function RequestStatus({ title, error, retry }: { title: string; error?: string; retry?: () => void }) {
  return (
    <section aria-atomic="true" className="insights-panel job-empty" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <h2>{title}</h2>
          <p>{error}</p>
          {retry && <button type="button" className="primary-action" onClick={retry}>Try again</button>}
        </>
      ) : <p>{title}</p>}
    </section>
  )
}
