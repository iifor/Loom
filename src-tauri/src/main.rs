#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent;
mod flow;
mod run;
mod session;
mod settings;
mod workspace;
use tauri::Manager;

fn main() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--migrate")) {
        if let Err(message) = run::tasks::path(&context.config().identifier)
            .and_then(|path| run::tasks::migrate(&path))
        {
            eprintln!("{message}");
            std::process::exit(1);
        }
        println!("任务存储已就绪");
        return;
    }
    tauri::Builder::default()
        .manage(session::sessions::Sessions::default())
        .manage(workspace::terminal::Terminals::default())
        .setup(|app| {
            let db = run::tasks::path(&app.config().identifier)?;
            let store = workspace::workspaces::store(app.handle())?;
            tauri::async_runtime::spawn(run::run_queue::listen(db, store));
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<workspace::terminal::Terminals>().close_all();
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            settings::get_workbench_settings,
            settings::save_workbench_settings,
            workspace::files::list_files,
            workspace::files::read_file,
            workspace::files::save_file,
            workspace::files::change_file,
            workspace::images::stage_task_image,
            workspace::terminal::open_terminal,
            workspace::terminal::write_terminal,
            workspace::terminal::resize_terminal,
            workspace::terminal::close_terminal,
            agent::agents::detect_agents,
            agent::models::list_agent_models,
            run::run_queue::enqueue_task,
            run::run_queue::queue_next_task,
            run::run_queue::control_task,
            run::run_queue::delete_task_run,
            run::dynamic::enqueue_dynamic_flow,
            run::dynamic::resolve_human_step,
            run::tasks::list_task_runs,
            run::tasks::decide_step,
            run::trace::run_trace,
            workspace::review::review_files,
            workspace::review::review_patch,
            flow::deliverables::list_deliverables,
            flow::deliverables::save_deliverable,
            flow::instructions::list_instructions,
            flow::instructions::save_instruction,
            flow::templates::load_default_flow,
            flow::templates::save_default_flow,
            flow::templates::reset_default_flow,
            flow::templates::preview_protocol,
            flow::protocol::list_dynamic_flows,
            flow::protocol::save_dynamic_flow,
            flow::protocol::delete_dynamic_flow,
            flow::processes::list_processes,
            flow::processes::save_process,
            flow::processes::delete_process,
            run::proposals::request_change,
            run::proposals::resolve_change,
            workspace::workspaces::project_workspaces,
            workspace::workspaces::new_workspace,
            session::sessions::new_free_chat,
            session::sessions::delete_workspace_conversation,
            session::sessions::session_view,
            session::sessions::send_turn,
            session::sessions::cancel_turn,
            session::sessions::answer_permission,
            session::sessions::turn_log
        ])
        .build(context)
        .expect("工作台启动失败")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                agent::controlled_cli::shutdown();
            }
        });
}
