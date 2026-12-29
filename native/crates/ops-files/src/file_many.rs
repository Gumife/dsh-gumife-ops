//! Multiple read-only file observations in one process, with one aggregate byte cap.
use super::*;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadManyArgs {
    files: Vec<ReadRange>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadRange {
    path: String,
    #[serde(default = "one")]
    offset: usize,
    #[serde(default = "output_budget_rows")]
    limit: usize,
}
const NEXT_ACTION: &str = "Resume remaining files from nextIndex. Follow each file's nextOffset for more lines; for truncatedInLine use that file's hex inspection guidance.";

pub(super) fn read_files(request: &Request) -> Result<Value> {
    let args: ReadManyArgs = serde_json::from_value(request.args.clone())?;
    if args.files.is_empty() || args.files.len() > 32 {
        return Err(Failure::new(
            "INVALID_ARGUMENT",
            "read_files accepts 1-32 files",
        ));
    }
    if args
        .files
        .iter()
        .any(|file| file.offset == 0 || file.limit == 0 || file.limit > 10_000)
    {
        return Err(Failure::new(
            "INVALID_ARGUMENT",
            "read_files offset starts at 1 and limit is 1-10000",
        ));
    }
    let total = args.files.len();
    // Keep the longest possible aggregate fields reserved before reading any file.
    let mut value = json!({"status":"completed","phase":"verify","changed":0,"matched":total,"failed":total,"complete":false,"truncated":false,"effectState":"none","items":[],"total":total,"nextIndex":total,"pending":total,"nextAction":NEXT_ACTION});
    // The envelope validates the request's budget, so the page must be assembled to that same
    // number. Assembling to this crate's own MAX_OUTPUT_BYTES produced a page the worker accepted
    // and the transport then refused with OUTPUT_LIMIT.
    let mut room = request.page_budget().saturating_sub(output::size(&value) + 1);
    let mut items = Vec::new();
    let mut failed = 0;
    let mut complete = true;
    let mut truncated = false;
    let sink = request.output_sink.as_deref();
    let (mut observed_count, mut source_failed, mut source_complete) = (0, 0, true);
    let mut inline_closed = false;
    'ranges: for group in args.files.chunks(prefetch::WIDTH) {
        if sink.is_some_and(|sink| sink.exhausted()) || (room < 1024 && sink.is_none()) {
            break;
        }
        let authorized = group
            .iter()
            .map(|file| {
                (
                    file.path.clone(),
                    request.authorize_path(Path::new(&file.path)),
                )
            })
            .collect();
        let prepared = prefetch::load(authorized, &load_inspection);
        for (file, prepared) in group.iter().zip(prepared) {
            // Once inline output fills, only a bounded capture may observe further files.
            if sink.is_some_and(|sink| sink.exhausted()) {
                break 'ranges;
            }
            if room < 1024 {
                if sink.is_none() {
                    break 'ranges;
                }
                inline_closed = true;
            }
            let observed = prepared.and_then(|prepared| {
                inspect_prepared(
                    InspectArgs {
                        path: file.path.clone(),
                        offset: file.offset,
                        limit: file.limit,
                        encoding: utf8(),
                        view: text(),
                    },
                    prepared,
                    room.saturating_sub(1),
                    true,
                    sink.map(|sink| (sink, true)),
                )
            });
            let item = match observed {
                Ok(item) => item,
                Err(error) => {
                    let item = json!({"path":file.path,"status":"error","complete":false,"items":[],"error":error});
                    if let Some(sink) = sink {
                        sink.push(&item);
                        sink.source(item.clone());
                    }
                    item
                }
            };
            observed_count += 1;
            let facts = sink.map_or_else(|| item.clone(), |sink| sink.last_source());
            source_failed += usize::from(facts.get("error").is_some());
            source_complete &= facts["complete"] == true;
            let size = output::size(&item) + 1;
            if inline_closed || size > room {
                if let Some(sink) = sink {
                    sink.clipped();
                    inline_closed = true;
                    continue;
                }
                break 'ranges;
            }
            room -= size;
            if item.get("error").is_some() {
                failed += 1;
            }
            complete &= item["complete"] == true;
            truncated |= item["truncated"] == true;
            items.push(item);
        }
    }
    if let Some(sink) = sink {
        let full = source_complete && observed_count == total;
        let mut source = value.clone();
        source["status"] = json!(ops_protocol::status_of(full));
        source["complete"] = json!(full);
        source["truncated"] = json!(!full);
        source["matched"] = json!(observed_count - source_failed);
        source["failed"] = json!(source_failed);
        source["nextIndex"] = json!(observed_count);
        source["pending"] = json!(total - observed_count);
        if full {
            source.as_object_mut().unwrap().remove("nextAction");
        }
        sink.source(source);
    }
    let returned = items.len();
    complete &= returned == total;
    value["status"] = json!(ops_protocol::status_of(complete));
    value["complete"] = json!(complete);
    value["truncated"] = json!(truncated || returned < total);
    value["matched"] = json!(returned - failed);
    value["failed"] = json!(failed);
    value["nextIndex"] = json!(returned);
    value["pending"] = json!(total - returned);
    value["items"] = json!(items);
    if complete {
        value
            .as_object_mut()
            .expect("result object")
            .remove("nextAction");
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(root: &Path, files: &[(&str, usize, usize)], budget: usize) -> Request {
        let list: Vec<Value> = files
            .iter()
            .map(|(path, offset, limit)| json!({ "path": path, "offset": offset, "limit": limit }))
            .collect();
        let mut request: Request = serde_json::from_value(json!({
            "root": root,
            "root_identity": "test",
            "scope": "test",
            "tool": "read_files",
            "args": { "files": list },
        }))
        .unwrap();
        request.output_budget = budget;
        request
    }

    fn fixture(tag: &str, body: &[u8]) -> std::path::PathBuf {
        let root = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("dsh-ops-many-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("big.txt"), body).unwrap();
        root
    }

    /// The page is assembled to the request's budget because that is the number the envelope
    /// validates. Assembling to this crate's own ceiling produced a page no wire would carry: the
    /// caller got OUTPUT_LIMIT instead of a nextOffset.
    #[test]
    fn a_page_over_the_request_budget_is_paged_rather_than_refused() {
        let root = fixture("budget", &vec![b'x'; 40_000]);
        let file = root.join("big.txt");
        let budget = 8 * 1024;
        let value = read_files(&request(&root, &[(file.to_str().unwrap(), 1, 10_000)], budget)).unwrap();
        assert_eq!(value["truncated"], json!(true), "{value}");
        // read_files resumes by file index at the top and by line offset inside each item.
        let resume = value["nextIndex"].as_u64().unwrap_or(0)
            + value["items"][0]["nextOffset"].as_u64().unwrap_or(0)
            + value["items"][0]["nextIndex"].as_u64().unwrap_or(0);
        assert!(
            resume >= 1,
            "a truncated page must say where to resume: {}",
            &value["items"][0].to_string()[..200.min(value["items"][0].to_string().len())]
        );
        assert!(
            output::size(&value) <= budget,
            "the page must fit the budget it was assembled to: {} > {budget}",
            output::size(&value)
        );
        std::fs::remove_dir_all(&root).ok();
    }

    /// A page that fits keeps the shape callers already read: complete, not truncated.
    #[test]
    fn a_page_that_fits_reports_itself_complete() {
        let root = fixture("small", b"one\ntwo\nthree\n");
        let file = root.join("big.txt");
        let value = read_files(&request(&root, &[(file.to_str().unwrap(), 1, 10)], 32 * 1024)).unwrap();
        assert_ne!(value["truncated"], json!(true), "{value}");
        std::fs::remove_dir_all(&root).ok();
    }
}