//! Premiere XML 片段与轨道模板拼装。
use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) fn xml_video_clip(
    clip_id: &str,
    file_id: &str,
    name: &str,
    filepath_url: &str,
    fps: u64,
    start: u64,
    end: u64,
    w: u64,
    h: u64,
    horiz: f64,
    vert: f64,
    scale_pct: f64,
    alpha_pct: f64,
    label: &str,
    keyframes: &[(u64, f64, f64)],
) -> String {
    let dur = end.saturating_sub(start).max(1);
    let fname = xml_file_display_name(filepath_url, name);
    let mut kf_xml = String::new();
    for (when, kh, kv) in keyframes {
        kf_xml.push_str(&format!(
            "\n\t\t\t\t\t\t\t\t\t\t<keyframe>\n\t\t\t\t\t\t\t\t\t\t\t<when>{}</when>\n\t\t\t\t\t\t\t\t\t\t\t<value><horiz>{:.5}</horiz><vert>{:.5}</vert></value>\n\t\t\t\t\t\t\t\t\t\t</keyframe>",
            when, kh, kv
        ));
    }
    let path_tag = if filepath_url.is_empty() {
        String::new()
    } else {
        format!("\n\t\t\t\t\t\t\t\t<pathurl>{}</pathurl>", filepath_url)
    };
    let opacity_filter = if (alpha_pct - 100.0).abs() > 0.1 {
        format!(
            "\n\t\t\t\t\t\t\t<filter>\n\t\t\t\t\t\t\t\t<effect>\n\t\t\t\t\t\t\t\t\t<name>Opacity</name>\n\t\t\t\t\t\t\t\t\t<effectid>opacity</effectid>\n\t\t\t\t\t\t\t\t\t<effectcategory>motion</effectcategory>\n\t\t\t\t\t\t\t\t\t<effecttype>motion</effecttype>\n\t\t\t\t\t\t\t\t\t<mediatype>video</mediatype>\n\t\t\t\t\t\t\t\t\t<pproBypass>false</pproBypass>\n\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\t\t\t\t\t\t\t\t\t\t<parameterid>opacity</parameterid>\n\t\t\t\t\t\t\t\t\t\t<name>Opacity</name>\n\t\t\t\t\t\t\t\t\t\t<valuemin>0</valuemin>\n\t\t\t\t\t\t\t\t\t\t<valuemax>100</valuemax>\n\t\t\t\t\t\t\t\t\t\t<value>{:.2}</value>\n\t\t\t\t\t\t\t\t\t</parameter>\n\t\t\t\t\t\t\t\t</effect>\n\t\t\t\t\t\t\t</filter>",
            alpha_pct.clamp(0.0, 100.0)
        )
    } else {
        String::new()
    };
    format!(
        "\t\t\t\t\t\t<clipitem id=\"{clip_id}\" frameBlend=\"FALSE\">\n\
\t\t\t\t\t\t\t<name>{clip_name}</name>\n\
\t\t\t\t\t\t\t<duration>1080000</duration>\n\
\t\t\t\t\t\t\t<enabled>TRUE</enabled>\n\
\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t<start>{start}</start>\n\
\t\t\t\t\t\t\t<end>{end}</end>\n\
\t\t\t\t\t\t\t<in>90000</in>\n\
\t\t\t\t\t\t\t<out>{out}</out>\n\
\t\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>\n\
\t\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>\n\
\t\t\t\t\t\t\t<file id=\"{file_id}\">\n\
\t\t\t\t\t\t\t\t<name>{fname}</name>{path_tag}\n\
\t\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t\t<media><video><duration>18000</duration><samplecharacteristics><rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate><width>{w}</width><height>{h}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video></media>\n\
\t\t\t\t\t\t\t</file>\n\
\t\t\t\t\t\t\t<filter>\n\
\t\t\t\t\t\t\t\t<effect>\n\
\t\t\t\t\t\t\t\t\t<name>Basic Motion</name>\n\
\t\t\t\t\t\t\t\t\t<effectid>basic</effectid>\n\
\t\t\t\t\t\t\t\t\t<effectcategory>motion</effectcategory>\n\
\t\t\t\t\t\t\t\t\t<effecttype>motion</effecttype>\n\
\t\t\t\t\t\t\t\t\t<mediatype>video</mediatype>\n\
\t\t\t\t\t\t\t\t\t<pproBypass>false</pproBypass>\n\
\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\
\t\t\t\t\t\t\t\t\t\t<parameterid>center</parameterid>\n\
\t\t\t\t\t\t\t\t\t\t<name>Center</name>\n\
\t\t\t\t\t\t\t\t\t\t<value><horiz>{horiz:.5}</horiz><vert>{vert:.5}</vert></value>{kf_xml}\n\
\t\t\t\t\t\t\t\t\t</parameter>\n\
\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\
\t\t\t\t\t\t\t\t\t\t<parameterid>scale</parameterid>\n\
\t\t\t\t\t\t\t\t\t\t<name>Scale</name>\n\
\t\t\t\t\t\t\t\t\t\t<valuemin>0</valuemin>\n\
\t\t\t\t\t\t\t\t\t\t<valuemax>1000</valuemax>\n\
\t\t\t\t\t\t\t\t\t\t<value>{scale_pct:.2}</value>\n\
\t\t\t\t\t\t\t\t\t</parameter>\n\
\t\t\t\t\t\t\t\t</effect>\n\
\t\t\t\t\t\t\t</filter>{opacity_filter}\n\
\t\t\t\t\t\t\t<labels><label2>{label}</label2></labels>\n\
\t\t\t\t\t\t</clipitem>",
        clip_id = esc_attr(clip_id),
        clip_name = esc(name),
        fps = fps,
        start = start,
        end = end,
        out = 90000 + dur,
        file_id = esc_attr(file_id),
        fname = esc(&fname),
        path_tag = path_tag,
        w = w.max(1),
        h = h.max(1),
        horiz = horiz,
        vert = vert,
        kf_xml = kf_xml,
        scale_pct = scale_pct.clamp(0.0, 1000.0),
        opacity_filter = opacity_filter,
        label = esc(label),
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn xml_audio_clip(
    clip_id: &str,
    file_id: &str,
    name: &str,
    filepath_url: &str,
    fps: u64,
    start: u64,
    end: u64,
    label: &str,
) -> String {
    let dur = end.saturating_sub(start).max(1);
    let fname = xml_file_display_name(filepath_url, name);
    let path_tag = if filepath_url.is_empty() {
        String::new()
    } else {
        format!("\n\t\t\t\t\t\t\t\t<pathurl>{}</pathurl>", filepath_url)
    };
    format!(
        "\t\t\t\t\t\t<clipitem id=\"{clip_id}\" premiereChannelType=\"Stereo\">\n\
\t\t\t\t\t\t\t<name>{clip_name}</name>\n\
\t\t\t\t\t\t\t<enabled>TRUE</enabled>\n\
\t\t\t\t\t\t\t<duration>{dur}</duration>\n\
\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t<start>{start}</start>\n\
\t\t\t\t\t\t\t<end>{end}</end>\n\
\t\t\t\t\t\t\t<in>0</in>\n\
\t\t\t\t\t\t\t<out>{dur}</out>\n\
\t\t\t\t\t\t\t<file id=\"{file_id}\">\n\
\t\t\t\t\t\t\t\t<name>{fname}</name>{path_tag}\n\
\t\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t\t<media><audio><duration>{dur}</duration><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio></media>\n\
\t\t\t\t\t\t\t</file>\n\
\t\t\t\t\t\t\t<labels><label2>{label}</label2></labels>\n\
\t\t\t\t\t\t</clipitem>",
        clip_id = esc_attr(clip_id),
        clip_name = esc(name),
        dur = dur,
        fps = fps,
        start = start,
        end = end,
        file_id = esc_attr(file_id),
        fname = esc(&fname),
        path_tag = path_tag,
        label = esc(label),
    )
}

pub(super) fn wrap_video_track(targeted: bool, clips: &[String]) -> String {
    format!(
        "\t\t\t\t\t<track TL.SQTrackShy=\"0\" TL.SQTrackExpandedHeight=\"25\" TL.SQTrackExpanded=\"0\" MZ.TrackTargeted=\"{}\">\n{}\n\t\t\t\t\t\t<enabled>TRUE</enabled>\n\t\t\t\t\t\t<locked>FALSE</locked>\n\t\t\t\t\t</track>",
        if targeted { "True" } else { "False" },
        clips.join("\n")
    )
}

pub(super) fn wrap_audio_track(clips: &[String]) -> String {
    format!(
        "\t\t\t\t\t<track TL.SQTrackAudioKeyframeStyle=\"0\" TL.SQTrackAudioDisplayStyle=\"0\" TL.SQTrackShy=\"0\" TL.SQTrackCollapsedHeight=\"25\" TL.SQTrackExpanded=\"0\" MZ.TrackTargeted=\"1\" PannerCurrentValue=\"0.5\" PannerIsInverted=\"true\" PannerKeyframes=\"\" PannerStartKeyframe=\"-91445760000000000,0.5,0,0,0,0,0,0\" PannerName=\"Balance\" currentExplodedTrackIndex=\"0\" totalExplodedTrackCount=\"2\" premiereTrackType=\"Stereo\">\n{}\n\t\t\t\t\t\t<enabled>TRUE</enabled>\n\t\t\t\t\t\t<locked>FALSE</locked>\n\t\t\t\t\t\t<outputchannelindex>1</outputchannelindex>\n\t\t\t\t\t</track>",
        clips.join("\n")
    )
}
