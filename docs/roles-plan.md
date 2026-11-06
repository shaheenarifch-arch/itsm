# ITSM P1 step 9: Roles & access — PLAN (awaiting Shaheen's approval)

Status: **plan only**. No ITSM code is changed by this document. Source: read-only Table API queries on PDI dev468497 (`sys_user_role`, `sys_user_role_contains`).
Rule: ideas only, rebuilt fresh. Names and descriptions are used as reference; no ServiceNow code, ACL scripts or XML is copied.

## 1. What the PDI actually has
- **721 roles** in `sys_user_role` (592 core + 129 scoped-app roles named `scope.role`), ~830 containment rows across 302 parent roles.
- Not one of these is "ITSM-shaped" only. Most (about 70%) are platform plumbing: Flow Designer, UI Builder, Now Assist, Data Fabric, IDE, App Engine, MID server, Instance Scan, etc.
- Note: a plain `sn query` returns at most ~200 rows, so I paged by name prefix to get everything. About 46 containment rows point at roles whose names I could not resolve (shown as `?`); I will re-check them during capture.

## 2. Proposal: how to treat 721 roles
Rebuilding 721 literal roles with permission grids would be mostly empty rows. Proposed tiers (please confirm):
1. **Tier A, working roles (~60 to 80)**: every role that touches a module ITSM has now (incident, request, change, problem, knowledge, catalog, CMDB, asset, reporting, approvals, user/group admin, self-service, SLA, audit, impersonation, integration/API). Full permission grid, server enforcement, UI gating, tests.
2. **Tier B, defined, module pending (~remaining platform and app roles)**: created as built-in locked roles with name, description, containment and "module pending" flag, so the role list matches the PDI 1:1. They grant nothing until a module exists (SPM/agile P3, Flow Designer, etc.). Grid is empty but visible.
3. **Tier C, not applicable**: roles for ServiceNow-internal tooling (IDE, upgrade, instance clone, etc.) are still listed but marked "no ITSM equivalent". Say if you would rather omit them.

## 3. Phases (one PR each, so each can be reviewed)
- **9a Capture docs**: `docs/roles-matrix.md` (every role by area: description, contained roles, access by module read/create/write/delete/approve) and `docs/roles-map.md` (PDI role, ITSM role, back-end profile, "defined, module pending" flags). Matrix access is derived from ACL summaries per table/operation (read-only `sys_security_acl` + `sys_security_acl_role`).
- **9b Server role model** (`server/src/rbac.js` and friends): roles, containment with cycle check, permissions as module x action (read/create/update/delete/approve/assign/admin), role to back-end profile mapping. A single `authorize(user, module, action, record)` used by **every** endpoint; 403 on denial. Record-level rules (self-service sees own tickets, team members see team queue, approvers see items waiting on them). Field-level hide/read-only for sensitive fields.
- **9c Tables from your addition**: Users, Groups, Assignment groups (queue, on-call, escalation, business hours, skills, "is lead"), Roles, Personas, and the five link tables (each row: who, when, why). Each with list, form, search, filters, import/export and API (`/api/users`, `/api/groups`, ...), OpenAPI updated.
- **9d Behaviour**: effective access = direct + via groups + via personas + contained roles (shown on the user form); assignment group then assignee-from-members-only on incident/request/change; auto-assignment rules by category/CI/location; Board "my groups" filter; persona drives landing page, nav and dashboard after sign-in.
- **9e Admin UI**: Admin > Users / Groups / Assignment groups / Roles / Personas; role view with permission grid and holders; create/edit/clone/deactivate; built-ins locked; "Check access" tool; audit log of every role/permission/link change in Admin > Audit; tooltips ("Needs the change manager role"); help text and links on every screen.
- **9f Seed and Floppy**: seed (#13): 5 assignment groups (Service Desk, Network, Server, Apps, Security), 4 security groups, all 11 personas, test users spread across them plus one per major role group. Floppy tools for these tables by words, always plan + Approve. Every button added to the #13 inventory. Role descriptions go through the #17 translation keys; impersonation (#16) admin-only via this model.
- **9g Tests**: per role, allowed actions succeed and blocked return 403; containment inheritance; record-level rules; persona bundle application; UI smoke test per test role against the matrix.

## 4. Open questions for Shaheen
1. OK with tiers A/B/C above, or do you want all 721 fully built (large, mostly empty)?
2. Role names: keep PDI names verbatim (`itil`, `change_manager`) with friendly display names ("Service Desk Agent")? I propose yes, both.
3. Existing mock roles (Service Desk Agent, Administrator, Portal user) map onto `itil`, `admin`, self-service; the current iTop profiles stay the back-end side.
4. Persistence: the mock backend is in-memory. For real iTop, store roles/links in a small server-side store (SQLite/JSON file) rather than iTop? I propose a server-side store with audit.
5. Split into the 9a to 9g PRs, or one big one?
6. Key core ITSM roles confirmed present: itil, itil_admin, change_manager, problem_manager, knowledge, knowledge_admin, catalog, catalog_manager, approver_user, asset, cmdb_read, sn_cmdb_admin, report_user, user_admin, role_admin, sla_admin, admin. Plus the personas in your table map onto these.

## 5. Key containment seen (for reference)

- `admin` contains: action_write_enabled, attachment_admin, cross_scope_privilege_admin, development_permission_viewer, flow_write_enabled, http_client_admin, mi_admin, next_experience_admin, nlu_admin, outbound_http_request_admin, sn_ace.ace_user, sn_admin_center.admin, sn_deploy_pipeline.deployment_pipeline_admin, sn_employee.admin, sn_hr_sp.esc_admin, sn_nowassist_admin.nsa_admin, sn_pipeline.pipeline_admin, sn_templated_snip.template_snippet_admin, taxonomy_admin, va_auth_admin
- `itil` contains: ?, agent_workspace_user, app_service_user, certification, cmdb_query_builder, cmdb_read, dependency_views, email_composer, service_status_subscriber, sn_gd_guidance.guidance_user, sn_incident_write, sn_itam_recomm.recommendations_read, sn_problem_write, sn_request_write, sn_sla_definition_query, sn_sow.sow_home, sn_sow.sow_user, snc_platform_rest_api_access, template_editor, tracked_file_reader, view_changer, viz_creator
- `itil_admin` contains: assessment_admin, cmdb_read, sn_bm_client.benchmark_data_viewer
- `change_manager` contains: ?, certification, dynamic_schema_writer, personalize_decision_table_input, sn_chg_soc.change_soc_admin, sn_itam_recomm.recommendations_read, sn_sttrm_attribute_read, sttrm_category_manager, tracked_file_reader, viz_creator
- `problem_manager` contains: problem_coordinator
- `knowledge_admin` contains: knowledge
- `asset` contains: canvas_user, category_manager, cmdb_query_builder, cmdb_read, contract_manager, financial_mgmt_user, inventory_user, sn_itam_recomm.recommendations_read
- `soap` contains: soap_create, soap_delete, soap_ecc, soap_query, soap_script, soap_update
- `user_admin` contains: ?, scan_user, sn_ace.ace_user, sn_cicd.sys_ci_automation
- `sla_manager` contains: flow_operator

## 6. Full role list (names), grouped by area
Grouping is a first heuristic by name; it will be refined in `roles-matrix.md`.

### Platform / admin (350)
`access_analyzer_admin`, `access_control_read_admin`, `action_category_creator`, `action_designer`, `action_write_enabled`, `activity_admin`, `activity_stream_admin`, `actsub_admin`, `adaptive_auth_admin`, `adaptive_auth_policy_admin`, `admin`, `agent_admin`, `agent_security_admin`, `ai_native_experience_analytics_admin`, `ai_security_admin`, `ai_user_admin`, `aig_admin`, `ais_admin`, `ais_high_security_admin`, `aisa_admin`, `aix_admin`, `aix_canvas_admin`, `aix_config_admin`, `aix_devtools_admin`, `aix_exp_admin`, `aix_notification_admin`, `aix_page_admin`, `aix_widget_admin`, `aix_widget_mapping_admin`, `analytics_admin`, `analytics_categories_admin`, `analytics_filter_admin`, `analytics_task_admin`, `announcement_admin`, `antivirus_admin`, `api_service_admin`, `app_author_admin`, `app_engine_admin`, `app_resource_quota_admin`, `app_service_admin`, `app_template_admin`, `application_runtime_policy_admin`, `approval_admin`, `assessment_admin`, `asset_licensing_admin`, `asset_system_admin`, `asset_task_admin`, `assignment_rule_admin`, `atf_test_admin`, `attachment_admin`, `audit_admin`, `auth_factors_admin`, `background_script_admin`, `bsm_legacy_admin`, `business_calendar_admin`, `business_process_admin`, `business_rule_admin`, `caching_admin`, `canvas_admin`, `catalog_admin`, `catalog_lookup_admin`, `cds_client_admin`, `certification_admin`, `certification_filter_admin`, `change_model_script_admin`, `chat_admin`, `chat_analytics_admin`, `chat_survey_admin`, `choice_script_admin`, `client_script_admin`, `clone_admin`, `clone_profile_admin`, `cloud_admin`, `cluster_node_admin`, `cmdb_dedup_admin`, `cmdb_import_api_admin`, `cmdb_inst_admin`, `cmdb_ms_admin`, `cmdb_payload_admin`, `codesigning_base_admin`, `connection_admin`, `content_admin`, `contract_system_admin`, `core_ui_analytics_admin`, `core_ui_analytics_viewer`, `cors_rule_admin`, `credential_admin`, `cross_scope_privilege_admin`, `currency_admin`, `currency_instance_admin`, `currency_instance_report_admin`, `customer_update_report_on`, `customer_update_report_view`, `cxs_script_admin`, `dashboard_admin`, `data_classification_admin`, `data_discovery_admin`, `data_interface_admin`, `data_kit_data_privacy_admin`, `data_lookup_admin`, `data_manager_admin`, `data_mgmt_tools_admin`, `data_policy_admin`, `data_privacy_admin`, `data_privacy_channel_admin`, `data_product_admin`, `decision_table_admin`, `df_connection_admin`, `discovery_admin`, `dm_user_role_read`, `document_admin`, `ecmdb_admin`, `email_access_restriction_admin`, `email_account_admin`, `email_admin`, `email_api_send`, `email_bounce_admin`, `email_client_admin`, `email_client_quick_message_author`, `email_client_template_read`, `email_client_template_write`, `email_composer`, `email_digest_admin`, `email_log_viewer`, `embedded_help_admin`, `evam_admin`, `events_admin`, `events_dashboard_viewer`, `events_scheduler_dashboard_viewer`, `events_viewer`, `export_rest_api`, `export_set_admin`, `export_set_scheduler`, `external_app_install_admin`, `fd_read_actions`, `fd_read_flows`, `filter_admin`, `filter_global`, `filter_group`, `financial_mgmt_admin`, `flow_admin`, `flow_designer`, `flow_designer_scripting`, `flow_operator`, `flow_report_viewer`, `flow_write_enabled`, `form_admin`, `formula_admin`, `function_field_admin`, `global_genai_admin`, `graph_schema_admin`, `graphql_schema_admin`, `guarded_script_admin`, `guided_tour_admin`, `hermes_admin`, `hp_publisher_admin`, `http_client_admin`, `iamsync_admin`, `iar_admin`, `ih_import`, `image_admin`, `impersonator`, `import_admin`, `import_scheduler`, `import_set_loader`, `import_transformer`, `inbound_integration_metering_admin`, `instance_operator`, `interaction_admin`, `interaction_agent`, `interaction_integration_user`, `inventory_admin`, `ipki_auth_admin`, `itil_admin`, `itom_admin`, `kafka_admin`, `kafka_namespace_admin`, `knowledge_admin`, `ldap_admin`, `license_viewer`, `list_updater`, `live_feed_admin`, `localization_admin`, `megaphone_admin`, `metric_admin`, `mi_admin`, `miac_admin`, `mid_server`, `ml_admin`, `mobile_admin`, `mobile_analytics_admin`, `mobile_analytics_viewer`, `mobile_client_script_debugger`, `mobile_experience_admin`, `mobile_metadata_report_admin`, `mobile_oneextend_admin`, `mobile_shared_device_mode_enabler`, `mp_document_admin`, `mutex_admin`, `nds_admin`, `next_experience_admin`, `nlq_admin`, `nlu_admin`, `notification_admin`, `notification_category_admin`, `notification_classification_admin`, `notification_dashboard_admin`, `notification_provider_admin`, `notification_record_filter_admin`, `now_assist_data_privacy_admin`, `now_experience_analytics_admin`, `now_experience_analytics_viewer`, `oauth_admin`, `og_cache_admin`, `og_instance_keys_admin`, `one_extend_admin`, `openapi_admin`, `outbound_http_request_admin`, `pa_admin`, `pa_kpi_signal_admin`, `pa_target_admin`, `pa_threshold_admin`, `password_policy_admin`, `password_reset_admin`, `password_reset_credential_manager`, `pd_author`, `pd_cancel`, `pd_content_author`, `pd_operator`, `pd_restarter`, `pd_trigger_author`, `personalize`, `personalize_choices`, `personalize_control`, `personalize_decision_table_input`, `personalize_dictionary`, `personalize_form`, `personalize_list`, `personalize_responses`, `personalize_rules`, `personalize_styles`, `personalize_ui`, `platform_analytics_admin`, `platform_document_management_admin`, `portal_analytics_admin`, `portal_notification_pref_admin`, `portfolio_admin`, `privileged_role_config_admin`, `problem_admin`, `problem_model_script_admin`, `provider_notification_subscription_admin`, `push_admin`, `query_range_role`, `quickactions_user`, `rate_limit_admin`, `related_list_admin`, `release_admin`, `reliability_metrics_admin`, `report_admin`, `report_alias_admin`, `response_header_admin`, `rest_api_explorer`, `rest_service`, `role_admin`, `role_delegator`, `role_delegator_admin`, `role_viewer`, `schedule_admin`, `script_fix_admin`, `script_include_admin`, `sdk_analytics_admin`, `sdk_install_admin`, `sdk_support_admin`, `sdk_sync_admin`, `search_relevancy_model_admin`, `service_admin`, `service_api_admin`, `service_model_security_admin`, `servicenow_otto_data_privacy_admin`, `sla_admin`, `sn_change_admin`, `sn_cmdb_admin`, `sn_cxs_admin`, `sn_dd_itsmmobile_mobilestudio`, `sn_help_admin`, `sn_process_mining_admin`, `sn_schedules_admin`, `sn_task_outage_admin`, `snc_platform_rest_api_access`, `soap_query_update`, `soap_update`, `source_control_admin`, `sso_config_admin`, `sttrm_admin`, `sttrm_script_admin`, `sys_es_latest_script_admin`, `syslog_viewer`, `system_scheduler_admin`, `tags_admin`, `taxonomy_admin`, `teamdev_configure_instance`, `text_search_admin`, `transform_definition_admin`, `transform_type_admin`, `ts_admin`, `txn_part_metrics_admin`, `ui_action_admin`, `ui_builder_admin`, `ui_interaction_admin`, `ui_interaction_developer`, `ui_macro_admin`, `ui_notification_admin`, `ui_page_admin`, `ui_policy_admin`, `ui_script_admin`, `update_set_admin`, `update_set_picker`, `update_set_preview_report_on`, `update_set_preview_report_view`, `update_set_previewer`, `update_version_report_on`, `update_version_report_view`, `upgrade_admin`, `upgrade_history_log_report_on`, `upgrade_history_log_report_view`, `usage_admin`, `user_admin`, `user_authn_admin`, `user_criteria_admin`, `user_impersonation_history_viewer`, `user_role_history_admin`, `user_role_history_viewer`, `ux_widget_admin`, `uxframework_designer`, `uxframework_user`, `va_auth_admin`, `virtual_agent_admin`, `virtual_agent_data_privacy_admin`, `viz_admin`, `vpe_admin`, `web_analytics_admin`, `web_service_admin`, `web_service_configuration_admin`, `wizard_admin`, `workflow_admin`, `workflow_creator`, `workflow_publisher`, `workflow_report_viewer`, `workspace_admin`, `workspace_list_admin`

### ITSM: incident / problem / change / request / task (25)
`approval_reporter`, `approver_user`, `change_manager`, `itil`, `localization_requestor`, `problem_coordinator`, `problem_manager`, `problem_task_analyst`, `sla_manager`, `sn_change_task_assigned_user`, `sn_chg_approval_def_script_editor`, `sn_incident_comments_write`, `sn_incident_read`, `sn_incident_task_assigned_user`, `sn_incident_write`, `sn_problem_write`, `sn_request_comments_write`, `sn_request_read`, `sn_request_write`, `sn_sla_definition_query`, `sn_sla_definition_read`, `sn_sttrm_attribute_read`, `sttrm_category_manager`, `task_editor`, `view_changer`

### Knowledge / catalog / service portal (30)
`aiux_service_read_only`, `app_service_user`, `catalog`, `catalog_builder_developer`, `catalog_builder_editor`, `catalog_channel_analyzer`, `catalog_editor`, `catalog_item_designer`, `catalog_lookup_manager`, `catalog_manager`, `catalog_template_editor`, `catalog_view_masked`, `chat_analytics_viewer`, `dm_user_criteria_read`, `knowledge`, `knowledge_coach`, `knowledge_domain_expert`, `knowledge_group_manager`, `knowledge_group_member`, `knowledge_manager`, `knowledge_view_as`, `password_reset_service_desk`, `service_editor`, `service_owner`, `service_status_subscriber`, `sn_service_desk_agent`, `sp_operator`, `technology_service_owner`, `telemetry_query_service_user`, `user_criteria_read`

### CMDB / asset / discovery (18)
`antivirus_viewer`, `asset`, `cmdb_manual_ci_ire_access`, `cmdb_ms_editor`, `cmdb_ms_user`, `cmdb_query_builder`, `cmdb_query_builder_read`, `cmdb_read`, `contract_manager`, `data_discovery_api_processor`, `data_discovery_auditor`, `dependency_views`, `discovery_operator`, `inventory_user`, `sam`, `scan_check_writer`, `scan_user`, `sn_cmdb_editor`

### Reporting / dashboards / analytics (25)
`ai_native_experience_analytics_viewer`, `analytics_instrumenter`, `analytics_viewer`, `api_analytics_read`, `canvas_user`, `dashboard_user`, `data_privacy_telemetry_accessor`, `guided_tour_analytics`, `ml_report_user`, `pa_analyst`, `pa_contributor`, `pa_data_collector`, `pa_power_user`, `pa_viewer`, `pdb_user`, `portal_analytics_viewer`, `report_global`, `report_group`, `report_publisher`, `report_scheduler`, `report_user`, `scheduler_dashboard_viewer`, `sdk_analytics_viewer`, `viz_creator`, `web_analytics_viewer`

### Integration / web service / API (12)
`data_privacy_api_processor`, `decision_table_crud_api`, `oauth_user`, `query_no_domain_table_api`, `soap`, `soap_create`, `soap_delete`, `soap_ecc`, `soap_query`, `soap_script`, `taas_api_read`, `taas_api_write`

### SPM / project / agile / financial (7)
`financial_mgmt_user`, `portfolio_editor`, `portfolio_viewer`, `sn_investment_funding_read`, `sn_ppm_finance_read`, `sn_release_read`, `sn_tm2_read`

### Security (0)


### Self-service / viewer (60)
`access_analyzer_ai_user`, `actsub_user`, `agent_workspace_user`, `aix_read`, `amb_viewer`, `audit_viewer`, `business_process_user`, `cannot_read_suggestions`, `cmn_schedule_user`, `cxs_feedback_reader`, `data_fabric_user`, `data_manager_user`, `data_mapping_user`, `data_product_user`, `decision_table_reader`, `development_permission_viewer`, `dm_sharing_levels_user`, `dm_user_group_read`, `dynamic_schema_reader`, `fd_read`, `fd_read_operations`, `fd_read_operations_all`, `formula_read`, `group_viewer`, `hermes_viewer`, `identity_access_audit_viewer`, `long_runner_poll_user`, `message_schema_viewer`, `metadata_scope_viewer`, `mp_document_user`, `nlu_user`, `now_assist_panel_user`, `one_extend_viewer`, `pdf_user`, `permitted_macro_template_viewer`, `physical_table_storage_stats_viewer`, `platform_ml_read`, `record_hierarchy_reader`, `reliability_metrics_viewer`, `response_header_viewer`, `rw_viewer`, `sn_devstudio_studio_preferences_user`, `sn_experimentation_read`, `sn_process_mining_power_user`, `sn_publications_recipients_list_user`, `sn_publications_recipients_user`, `sn_tm1_read`, `snc_read_only`, `snc_required_script_writer_permission`, `storage_disk_usage_stats_viewer`, `stream_connect_viewer`, `teamdev_user`, `template_read_global`, `tracked_file_reader`, `trigger_designer_read`, `txn_part_metrics_viewer`, `unified_plugin_read_only`, `user_login_history_viewer`, `ux_widget_read`, `workspace_user`

### Other core / unclassified (65)
`activity_creator`, `activity_stream_operator`, `address_simple_field_editor`, `app_template_author`, `app_template_runner`, `application_editor`, `application_owner`, `atf_test_designer`, `atf_ws_designer`, `bsm_legacy`, `business_process_manager`, `business_relationship_manager`, `business_stakeholder`, `category_manager`, `certification`, `context_rollback_executor`, `data_classification_auditor`, `data_interface_steward`, `data_privacy_auditor`, `data_privacy_channel_auditor`, `data_product_service`, `decision_result_editor`, `decision_rule_author`, `delegated_developer`, `df_data_steward`, `df_observer`, `doc_page_number_config_writer`, `doc_toc_config_writer`, `domain_picker`, `dynamic_schema_writer`, `enterprise_architect`, `gauge_maker`, `global_tags_creator`, `incident_manager`, `js_coverage_debugger`, `localization_editor`, `localization_fulfiller`, `localization_manager`, `log_debugger`, `log_points`, `ml_labeler`, `model_manager`, `nlu_editor`, `nobody`, `odbc`, `off_glide_log_writer`, `par_scheduler`, `platform_ml_create`, `platform_ml_write`, `public`, `record_hierarchy_writer`, `script_debugger`, `sn_process_mining_analyst`, `suggestion_exempt`, `teamdev_code_reviewer`, `template_editor`, `template_editor_global`, `template_editor_group`, `template_scheduler`, `trigger_designer`, `unlimited_createnow`, `user`, `ux_widget_editor`, `va_branding`, `workspace_configure_form_field`

### Scoped-app roles by application

- **appcollab**: `apiuser`
- **definition_usage_count**: `reader`
- **error_framework**: `admin`, `operator`
- **pd_shared**: `admin`, `user`
- **playbook**: `activity_def_read`, `admin`, `automation_user`, `content_author.public_access`, `designer_access`, `localization`, `write`, `write.public_access`
- **playbook_experience**: `admin`
- **sn_ace**: `ace_admin`, `ace_user`
- **sn_admin_center**: `admin`
- **sn_agent_recommend**: `recommendation_admin`
- **sn_agentic_usage**: `admin`, `user`
- **sn_app_eng_studio**: `admin`, `user`
- **sn_appclient**: `app_client_company_installer`, `app_client_user`
- **sn_at**: `agent`, `manager`
- **sn_bm_client**: `benchmark_admin`, `benchmark_data_viewer`
- **sn_build_agent**: `internal_agent`
- **sn_chg_soc**: `change_soc_admin`
- **sn_ci_gs_content**: `ci_guided_setup_admin`
- **sn_cicd**: `sys_ci_automation`
- **sn_cmdb_int_util**: `ipam_admin`, `sgc_admin`, `sgc_viewer`
- **sn_cmdb_ws**: `config_admin`
- **sn_collab_request**: `admin_write`, `basic_read`, `basic_write`, `collab_extras_entitlement`
- **sn_creatorstudio**: `admin`, `app_requestor`, `basic_fulfiller`, `basic_read`, `reports_viewer`, `request_table_configurator`, `restricted_user`, `user`
- **sn_deploy_pipeline**: `deployment_pipeline_admin`, `scan_suite_user`
- **sn_docker_spoke**: `docker_images_remote_table_user`, `docker_webhook_answer_subflow_user`, `docker_webhook_registry_user`
- **sn_employee**: `admin`
- **sn_ex_emp_fd**: `portal_stats_manager`
- **sn_experiment_core**: `experiments_user_read`
- **sn_fdih_dashboards**: `fdih_tabs_user`
- **sn_g_app_creator**: `global`
- **sn_gd_guidance**: `guidance_manager`, `guidance_user`
- **sn_gf**: `epmo_strategy_planner`, `goal_admin`, `goal_user_read`, `strategy_planner`, `strategy_planner_read`
- **sn_glider**: `admin`, `create_app_admin`, `ide_git_user`, `read_admin`, `write_admin`
- **sn_hr_sp**: `admin`, `esc_admin`
- **sn_ia_config**: `ia_admin`, `ia_user`
- **sn_intel_analyzer**: `similarity_analyzer_admin`
- **sn_itam_recomm**: `asset_recommendation_admin`, `recommendations_read`
- **sn_mab_api**: `admin`
- **sn_mif**: `integration.rest`, `mif_admin`, `mif_read`
- **sn_nb_action**: `next_best_action_admin`, `next_best_action_author`, `resource_generator_author`
- **sn_nlu_workbench**: `nlu_feedback_admin`
- **sn_nowassist_admin**: `nsa_admin`, `user`
- **sn_nowassist_diagn**: `admin`, `execution_result_message_user`, `execution_result_user`
- **sn_oe_sfs**: `sidebar_admin`, `sidebar_report_viewer`
- **sn_par_sche_export**: `par_scheduler_admin`
- **sn_pipeline**: `pipeline_admin`
- **sn_publications**: `admin`
- **sn_sd**: `success_dashboard_read`
- **sn_slm_timer**: `sla_timer_admin`
- **sn_sow**: `it_agent_dashboard_user`, `sow_home`, `sow_user`
- **sn_sow_admin**: `sn_sow_admin`
- **sn_sow_collab**: `sn_collab_sow_admin`
- **sn_sow_interaction**: `sn_interaction_sow_admin`
- **sn_sow_itsm_admin**: `sow_admin_user`
- **sn_sow_req**: `sn_request_sow_admin`
- **sn_ssa_core**: `self_service_manager`
- **sn_studio_commons**: `admin`
- **sn_sub_man**: `admin`
- **sn_table_bldr_wzd**: `table_bldr_wzd_admin`
- **sn_telemetry_data**: `observability_metric_creator`, `observability_metric_viewer`
- **sn_templated_snip**: `template_snippet_admin`, `template_snippet_reader`, `template_snippet_writer`
- **sn_tourbuilder**: `tour_admin`, `tour_user`
- **sn_udc**: `admin`, `basic_read`, `basic_write`
- **sn_uib_collab**: `sn_uib_collab_admin`
- **sn_vsc**: `ext_sec_task_manager`, `security_center_viewer`, `task_worker`
- **sn_wdf_token**: `wdf_admin`
- **sn_wn**: `content_creator`
- **sn_workflow_studio**: `workflow_studio_read`
- **sn_wwna**: `user`
- **workspace**: `activity_stream_restrict_create_filter_set`
